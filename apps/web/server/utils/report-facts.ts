import { and, desc, eq, gte, inArray, isNull, lt, min, notInArray, or, sql } from 'drizzle-orm'
import { alias, type BaseSQLiteDatabase } from 'drizzle-orm/sqlite-core'
import * as schema from '../db/schema'
import { INTERNAL_ROLES } from '../../shared/utils/constants'
import { clockState } from '../../shared/utils/sla'
import { periodBefore, type ChatFact, type ReportPeriod, type TicketFact } from '../../shared/utils/reports'

/** What reports are counted from (shared/utils/reports.ts). No text but titles is read, and no email addresses. */
type ReportDatabase = BaseSQLiteDatabase<'async', any, any>
/** More than this and the oldest are left out: a report has to fit in a Worker's memory. */
export const MAX_FACTS = 20_000

/** Accounts whose public replies aren't an answer from the team, as for SLA timers. */
const NOT_AN_ANSWER = ['automations', 'ai']
const u = schema.users
const byTheTeam = and(
  eq(u.isGuest, false),
  inArray(u.role, [...INTERNAL_ROLES]),
  or(isNull(u.botAppId), notInArray(u.botAppId, NOT_AN_ANSWER)),
)

/** Tickets and chats that were opened, resolved or open in the period or the one before it. */
export async function reportFacts(db: ReportDatabase, period: ReportPeriod, now = Date.now()) {
  const t = schema.tickets
  const c = schema.conversations
  const s = schema.ticketSla
  const from = new Date(periodBefore(period).start)
  const to = new Date(period.end)
  const tickets = or(
    and(gte(t.createdAt, from), lt(t.createdAt, to)),
    and(gte(t.resolvedAt, from), lt(t.resolvedAt, to)),
    inArray(t.status, ['Open', 'Pending']),
  )
  const chats = or(and(gte(c.createdAt, from), lt(c.createdAt, to)), eq(c.status, 'open'))
  const assignee = alias(u, 'assignee')
  const assigneeName = sql<string | null>`coalesce(${assignee.displayName}, ${assignee.name})`

  const [ticketRows, labelRows, replies, chatRows, chatReplies] = await Promise.all([
    db
      .select({
        id: t.id,
        reference: t.reference,
        title: t.title,
        // Older tickets have no title; their first line stands in.
        info: sql<string>`substr(${t.info}, 1, 200)`,
        createdAt: t.createdAt,
        resolvedAt: t.resolvedAt,
        status: t.status,
        urgency: t.urgency,
        assigneeId: t.assigneeId,
        assignee: assigneeName,
        company: schema.companies.name,
        role: u.role,
        isGuest: u.isGuest,
        firstReply: s.firstReply,
        resolution: s.resolution,
      })
      .from(t)
      .leftJoin(u, eq(u.id, t.creatorId))
      .leftJoin(assignee, eq(assignee.id, t.assigneeId))
      .leftJoin(schema.companies, eq(schema.companies.id, u.companyId))
      .leftJoin(s, eq(s.ticketId, t.id))
      .where(tickets)
      .orderBy(desc(t.id))
      .limit(MAX_FACTS + 1),
    db
      .select({ ticketId: schema.ticketLabels.ticketId, name: schema.labels.name })
      .from(schema.ticketLabels)
      .innerJoin(schema.labels, eq(schema.labels.id, schema.ticketLabels.labelId))
      .innerJoin(t, eq(t.id, schema.ticketLabels.ticketId))
      .where(tickets),
    db
      .select({ id: t.id, at: min(schema.comments.createdAt) })
      .from(schema.comments)
      .innerJoin(t, eq(t.id, schema.comments.ticketId))
      .innerJoin(u, eq(u.id, schema.comments.authorId))
      .where(and(tickets, eq(schema.comments.internal, false), byTheTeam))
      .groupBy(t.id),
    db
      .select({
        id: c.id,
        title: c.subject,
        createdAt: c.createdAt,
        status: c.status,
        assigneeId: c.assigneeId,
        assignee: assigneeName,
        company: schema.companies.name,
      })
      .from(c)
      .leftJoin(u, eq(u.id, c.customerId))
      .leftJoin(assignee, eq(assignee.id, c.assigneeId))
      .leftJoin(schema.companies, eq(schema.companies.id, u.companyId))
      .where(chats)
      .orderBy(desc(c.id))
      .limit(MAX_FACTS + 1),
    db
      .select({ id: c.id, at: min(schema.conversationMessages.createdAt) })
      .from(schema.conversationMessages)
      .innerJoin(c, eq(c.id, schema.conversationMessages.conversationId))
      .innerJoin(u, eq(u.id, schema.conversationMessages.authorId))
      .where(and(chats, eq(schema.conversationMessages.internal, false), byTheTeam))
      .groupBy(c.id),
  ])

  const labels = new Map<number, string[]>()
  for (const { ticketId, name } of labelRows) labels.set(ticketId, [...(labels.get(ticketId) ?? []), name])
  const moments = (rows: { id: number; at: Date | null }[]) =>
    new Map(rows.flatMap((r) => (r.at ? [[r.id, new Date(r.at).getTime()] as const] : [])))
  const repliedAt = moments(replies)
  const chatRepliedAt = moments(chatReplies)

  return {
    partial: ticketRows.length > MAX_FACTS || chatRows.length > MAX_FACTS,
    tickets: ticketRows.slice(0, MAX_FACTS).map((row): TicketFact => {
      const done = row.status === 'Resolved' || row.status === 'Closed'
      return {
        id: row.id,
        reference: row.reference,
        title: (row.title?.trim() || row.info.trim().split('\n')[0] || 'Untitled').slice(0, 140),
        createdAt: row.createdAt.getTime(),
        resolvedAt: row.resolvedAt?.getTime() ?? null,
        status: row.status,
        urgency: row.urgency,
        assigneeId: row.assigneeId,
        assignee: row.assignee,
        company: row.company,
        outside: row.isGuest !== false || !(INTERNAL_ROLES as readonly string[]).includes(row.role ?? ''),
        firstReplyAt: repliedAt.get(row.id) ?? null,
        labels: labels.get(row.id) ?? [],
        // Closed without an answer: there was nothing left to time, as on the ticket.
        slaFirstReply:
          row.firstReply && (row.firstReply.doneAt || !done) ? clockState(row.firstReply, done, now) : null,
        slaResolution: row.resolution ? clockState(row.resolution, done, now) : null,
      }
    }),
    chats: chatRows.slice(0, MAX_FACTS).map((row): ChatFact => ({
      id: row.id,
      title: row.title?.trim() || 'Support chat',
      createdAt: row.createdAt.getTime(),
      open: row.status === 'open',
      assigneeId: row.assigneeId,
      assignee: row.assignee,
      company: row.company,
      firstReplyAt: chatRepliedAt.get(row.id) ?? null,
    })),
  }
}

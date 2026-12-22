import { and, eq, inArray, sql } from 'drizzle-orm'
import { db, schema } from 'hub:db'
import type { DurableLike } from '../realtime'
import type { LiveArticle, LiveState, LiveStore } from './room'

const a = schema.articles
const l = schema.articleLive

const toBase64 = (bytes: Uint8Array) => {
  let text = ''
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(text)
}
const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const columns = ({ epoch, kind, state, revision }: LiveState) => ({
  epoch,
  kind,
  revision,
  state: toBase64(state),
  updatedAt: new Date(),
})

/** What is told to the rest of the server after a save: `/_jobs/article-saved`. */
export interface ArticleSaved {
  id: number
  revision: number
  byId: string | null
  before: string
}

/** The database behind one article's room. */
export function articleStore(id: number, durable: DurableLike | undefined): Omit<LiveStore, 'allowed'> {
  return {
    async load(): Promise<LiveArticle | null> {
      const [row] = await db.select().from(a).leftJoin(l, eq(l.articleId, a.id)).where(eq(a.id, id))
      if (!row) return null
      const { articles: article, article_live: live } = row
      return {
        title: article.title,
        body: shownBody(article.body),
        revision: article.revision,
        live: live && { ...live, state: fromBase64(live.state) },
      }
    },
    async start(live, replaces) {
      if (replaces) {
        await db
          .update(l)
          .set(columns(live))
          .where(and(eq(l.articleId, id), eq(l.epoch, replaces)))
      } else {
        await db
          .insert(l)
          .values({ articleId: id, ...columns(live) })
          .onConflictDoNothing()
      }
    },
    async save(from, text, next, byId) {
      const body = storedBody(text.body)
      const revision = next.revision
      // One step in the database: the document never says something else than the text of its revision.
      const [saved] = await db.batch([
        db
          .update(a)
          .set({ title: text.title, body, revision, updatedAt: new Date(), ...(byId && { updatedById: byId }) })
          .where(and(eq(a.id, id), eq(a.revision, from.revision)))
          .returning({ id: a.id }),
        db
          .update(l)
          .set(columns(next))
          .where(
            and(
              eq(l.articleId, id),
              eq(l.epoch, from.epoch),
              sql`exists (select 1 from ${a} where ${a.id} = ${id} and ${a.revision} = ${revision} and ${a.title} = ${text.title} and ${a.body} = ${body})`,
            ),
          ),
      ])
      return saved.length > 0
    },
    async keep(from, next) {
      await db
        .update(l)
        .set(columns(next))
        .where(and(eq(l.articleId, id), eq(l.epoch, from.epoch), eq(l.revision, from.revision)))
    },
    async copy(text, byId) {
      const original = await db.query.articles.findFirst({ where: eq(a.id, id), columns: { parentId: true } })
      const parentId = original?.parentId ?? null
      await db.insert(a).values({
        parentId,
        position: nextArticlePosition(parentId),
        title: `${text.title.slice(0, ARTICLE_TITLE_MAX - 20) || 'Untitled'} (other version)`,
        body: storedBody(text.body),
        creatorId: byId,
        updatedById: byId,
      })
    },
    saved(revision, byId, before) {
      const input: ArticleSaved = { id, revision, byId, before: before.body }
      const cloudflare = durable && { env: durable.env, context: durable.ctx, durable }
      knownSiteOrigin()
        .then((origin) => runJobRoute({ cloudflare }, '/_jobs/article-saved', origin, input))
        .catch((error) => useLogger('article-live').error('saved, but not announced', String(error)))
    },
  }
}

export interface LivePerson {
  id: string
  name: string
  /** The browser session, or the sign-in of the desktop or mobile app. */
  device: string | null
  grant: string | null
}

/** Who may write articles now, of these. */
export async function writersOf<T extends LivePerson>(people: T[]): Promise<Set<T>> {
  const ids = (list: (string | null)[]) => [...new Set(list.filter((id) => id !== null))]
  const [users, devices, grants] = await Promise.all([
    inChunks(ids(people.map((p) => p.id)), 80, (part) =>
      db.select().from(schema.users).where(inArray(schema.users.id, part)),
    ),
    inChunks(ids(people.map((p) => p.device)), 80, (part) =>
      db.select().from(schema.sessions).where(inArray(schema.sessions.id, part)),
    ),
    inChunks(ids(people.map((p) => p.grant)), 80, (part) =>
      db.select({ id: schema.apiTokens.id }).from(schema.apiTokens).where(inArray(schema.apiTokens.id, part)),
    ),
  ])
  const staff = new Set(users.filter((u) => !u.isGuest && !u.suspendedAt && isStaff(u)).map((u) => u.id))
  const open = new Set([...devices.filter((d) => !d.revokedAt), ...grants].map((row) => row.id))
  return new Set(
    people.filter((p) => {
      const signIns = ids([p.device, p.grant])
      return staff.has(p.id) && signIns.every((id) => open.has(id))
    }),
  )
}

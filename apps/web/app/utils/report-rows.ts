/** A row's name as people read it: days, weeks and months are stored as dates. */
export function reportRowName(name: string, by: ReportGroup | null) {
  if (by === 'month') return formatMonth(name.slice(0, 7))
  if (by !== 'day' && by !== 'week') return name
  return formatCalendarDay(name, { weekday: by === 'day' ? 'short' : undefined, day: 'numeric', month: 'short' })
}

const calendarDay = (d: string) => formatCalendarDay(d, { day: 'numeric', month: 'short', year: 'numeric' })
export const reportDays = (a: Pick<ReportAnswer, 'from' | 'to'>) =>
  a.from === a.to ? calendarDay(a.from) : `${calendarDay(a.from)} to ${calendarDay(a.to)}`

/** What the parts of one answer leave out, because it's said once for all of them. */
export const reportFrame: InjectionKey<{ dates: Ref<boolean>; examples: Ref<boolean> }> = Symbol('report frame')

const datePattern = /^(\d{4})-(\d{2})-(\d{2})$/
const timePattern = /^([01]\d|2[0-3]):([0-5]\d)$/

export function isRealDate(value) {
  const match = typeof value === 'string' && value.match(datePattern)
  if (!match) return false
  const [, year, month, day] = match.map(Number)
  const parsed = new Date(Date.UTC(year, month - 1, day))
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value
}

export const isTime = (value) => typeof value === 'string' && timePattern.test(value)
export const isLaterSameDay = (start, end) => isTime(start) && isTime(end) && end > start

export function isSupportedTimezone(timezone) {
  if (typeof timezone !== 'string' || (timezone !== 'UTC' && !timezone.includes('/'))) return false
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }).format(); return true } catch { return false }
}

function partsAt(instant, timezone) {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(instant)
  return Object.fromEntries(parts.filter((part) => part.type !== 'literal').map((part) => [part.type, Number(part.value)]))
}
function offsetAt(instant, timezone) {
  const parts = partsAt(instant, timezone)
  return Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute) - instant.getTime()
}

export function resolveLocalDateTime(date, time, timezone) {
  if (!isRealDate(date) || !isTime(time) || !isSupportedTimezone(timezone)) return null
  const [, year, month, day] = date.match(datePattern).map(Number)
  const [, hour, minute] = time.match(timePattern).map(Number)
  const wallTime = Date.UTC(year, month - 1, day, hour, minute)
  const offsets = new Set([-24, -12, 0, 12, 24].map((hours) => offsetAt(new Date(wallTime + hours * 3600000), timezone)))
  const matches = [...offsets].map((offset) => new Date(wallTime - offset)).filter((candidate) => {
    const parts = partsAt(candidate, timezone)
    return parts.year === year && parts.month === month && parts.day === day && parts.hour === hour && parts.minute === minute
  })
  return matches.length ? new Date(Math.min(...matches.map((match) => match.getTime()))) : null
}

export function eventStartInstant(event) {
  if (typeof event?.startsAt === 'string') {
    const parsed = Date.parse(event.startsAt)
    if (Number.isFinite(parsed)) return new Date(parsed)
  }
  return resolveLocalDateTime(event.date, event.startTime, event.timezone)
}

export function classifyEvent(event, now = new Date()) {
  const start = eventStartInstant(event)
  return start === null ? null : start > now ? 'upcoming' : 'past'
}

export function isEventEditable(event, now = new Date()) {
  return classifyEvent(event, now) === 'upcoming'
}

export function groupEvents(events, now = new Date()) {
  const upcoming = []
  const past = []
  events.forEach((event) => {
    const start = eventStartInstant(event)
    if (start === null) return
    const entry = { event, start: start.getTime() }
    if (start > now) upcoming.push(entry)
    else past.push(entry)
  })
  upcoming.sort((left, right) => left.start - right.start ||
    (left.event.bandId ?? 0) - (right.event.bandId ?? 0) || left.event.eventId - right.event.eventId)
  past.sort((left, right) => right.start - left.start ||
    (left.event.bandId ?? 0) - (right.event.bandId ?? 0) || left.event.eventId - right.event.eventId)
  const groupAdjacent = (entries) => {
    const grouped = []
    for (const { event } of entries) {
      const last = grouped.at(-1)
      if (last?.date === event.date) last.events.push(event)
      else grouped.push({ date: event.date, label: formatDateHeading(event.date, now), events: [event] })
    }
    return grouped
  }
  return { upcoming: groupAdjacent(upcoming), past: groupAdjacent(past) }
}

export function formatDateHeading(date, now = new Date()) {
  if (!isRealDate(date)) return null
  const [, year, month, day] = date.match(datePattern).map(Number)
  const calendarDay = Date.UTC(year, month - 1, day) / 86400000
  const today = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) / 86400000
  if (calendarDay === today) return 'Today'
  if (calendarDay === today + 1) return 'Tomorrow'
  if (calendarDay === today - 1) return 'Yesterday'
  return new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(year, month - 1, day))
}

export function formatEventDate(date) {
  if (!isRealDate(date)) return null
  const [, year, month, day] = date.match(datePattern).map(Number)
  return new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })
    .formatToParts(new Date(Date.UTC(year, month - 1, day)))
    .map((part) => part.type === 'year' ? date.slice(0, 4) : part.value).join('')
}

export function formatLocalTime(time) {
  if (!isTime(time)) return null
  const [, hour, minute] = time.match(timePattern).map(Number)
  return new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'UTC' }).format(new Date(Date.UTC(2000, 0, 1, hour, minute)) )
}

export function nextStartBoundary(events, now = new Date()) {
  const starts = events.map((event) => eventStartInstant(event)).filter((start) => start !== null && start > now)
  return starts.length ? new Date(Math.min(...starts.map((start) => start.getTime()))) : null
}

export function nextBrowserCalendarBoundary(now = new Date()) {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
}

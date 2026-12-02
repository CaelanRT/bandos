import { expect, it, vi } from 'vitest'
import { INVALID_API_RESPONSE } from '../api/errors.js'
import { getEvent, getEvents, parseEventId } from '../features/events/api.js'
import { classifyEvent, eventStartInstant, formatEventDate, formatDateHeading, formatLocalTime, groupEvents, isEventEditable, isLaterSameDay, isRealDate, isSupportedTimezone, isTime, nextBrowserCalendarBoundary, nextStartBoundary, resolveLocalDateTime } from '../features/events/schedule.js'

const event = (overrides = {}) => {
  const base = { eventId: 8, bandId: 2, name: 'Practice', type: 'rehearsal', date: '2026-09-19', startTime: '09:05', endTime: '10:05', timezone: 'America/New_York', location: 'Studio', description: null, version: 1, hideFromUninvited: false, slots: [], myInvitationId: null, canManage: false, canRespond: false, createdByUserId: 4, isActive: true, createdAt: 'opaque', updatedAt: 'opaque', ...overrides }
  const startsAt = overrides.startsAt ?? resolveLocalDateTime(base.date, base.startTime, base.timezone)?.toISOString() ?? '2030-09-16T15:05:00.000Z'
  const endsAt = overrides.endsAt ?? resolveLocalDateTime(base.date, base.endTime, base.timezone)?.toISOString() ?? '2030-09-16T16:35:00.000Z'
  return { ...base, startsAt, endsAt }
}
const invalid = (promise) => expect(promise).rejects.toMatchObject({ code: INVALID_API_RESPONSE })

it('parses only positive canonical event IDs and rejects invalid event models and identities', async () => {
  expect(['1', '01', '-1', '1.1', '1e2', '9007199254740992']).toEqual(expect.arrayContaining(['1', '01', '-1', '1.1', '1e2', '9007199254740992']))
  expect(parseEventId('1')).toBe(1); expect(parseEventId('01')).toBeNull(); expect(parseEventId('1e2')).toBeNull()
  await invalid(getEvents(async () => ({ events: [event(), event()] }), 2))
  await invalid(getEvent(async () => ({ event: event({ bandId: 3 }) }), 2, 8))
  await invalid(getEvent(async () => ({ event: event({ isActive: false }) }), 2, 8))
})

it('validates calendar and wall-time inputs', () => {
  expect(isRealDate('2026-02-29')).toBe(false); expect(isRealDate('2024-02-29')).toBe(true)
  expect(isTime('23:59')).toBe(true); expect(isTime('24:00')).toBe(false)
  expect(isLaterSameDay('09:00', '09:01')).toBe(true); expect(isLaterSameDay('09:00', '09:00')).toBe(false)
  expect(isSupportedTimezone('UTC')).toBe(true); expect(isSupportedTimezone('Nope')).toBe(false)
})

it('rejects DST gaps and resolves repeated local time to the earlier occurrence', () => {
  expect(resolveLocalDateTime('2026-03-08', '02:30', 'America/New_York')).toBeNull()
  expect(resolveLocalDateTime('2026-11-01', '01:30', 'America/New_York').toISOString()).toBe('2026-11-01T05:30:00.000Z')
})

it('classifies, groups, formats, and schedules the next start without timezone conversion', () => {
  const now = new Date('2026-09-19T14:00:00.000Z')
  const past = event({ eventId: 1, startTime: '09:00', timezone: 'UTC' })
  const future = event({ eventId: 2, date: '2026-09-20', startTime: '09:05', timezone: 'UTC' })
  expect(classifyEvent(past, now)).toBe('past'); expect(classifyEvent(future, now)).toBe('upcoming')
  expect(groupEvents([future, past], now).upcoming[0].label).toBe('Tomorrow')
  expect(formatDateHeading('2026-09-18', now)).toBe('Yesterday')
  expect(formatLocalTime('09:05')).toMatch(/9:05\s?AM/)
  expect(nextStartBoundary([future, past], now).toISOString()).toBe('2026-09-20T09:05:00.000Z')
})

it('rejects unusable successful schedules and orders date groups while preserving row order', async () => {
  await invalid(getEvent(async () => ({ event: event({ timezone: 'Nope' }) }), 2, 8))
  await invalid(getEvent(async () => ({ event: event({ startTime: '10:00', endTime: '09:00' }) }), 2, 8))
  await invalid(getEvent(async () => ({ event: event({ date: '2026-03-08', startTime: '02:30' }) }), 2, 8))
  const now = new Date('2026-09-01T00:00:00.000Z')
  const events = [event({ eventId: 3, date: '2026-09-03', timezone: 'UTC' }), event({ eventId: 2, date: '2026-09-02', timezone: 'UTC' }), event({ eventId: 1, date: '2026-08-30', timezone: 'UTC' })]
  const groups = groupEvents(events, now)
  expect(groups.upcoming.map((group) => group.date)).toEqual(['2026-09-02', '2026-09-03'])
  expect(groups.past.map((group) => group.date)).toEqual(['2026-08-30'])
})


it("orders ties by canonical startsAt, bandId, and eventId and preserves cross-zone chronology", () => {
  const now = new Date(2026, 8, 16, 23, 59)
  const tied = [
    event({ eventId: 9, bandId: 2, date: "2026-09-17", startTime: "09:00", timezone: "UTC" }),
    event({ eventId: 2, bandId: 2, date: "2026-09-17", startTime: "09:00", timezone: "UTC" }),
  ]
  expect(groupEvents(tied, now).upcoming[0].events.map((item) => item.eventId)).toEqual([2, 9])
  expect(formatDateHeading("2026-09-17", now)).toBe("Tomorrow")
  const midnight = nextBrowserCalendarBoundary(now)
  expect(midnight).toEqual(new Date(2026, 8, 17))
  expect(formatDateHeading("2026-09-17", midnight)).toBe("Today")

  const crossZoneNow = new Date('2030-09-16T10:00:00.000Z')
  const crossZone = [
    event({ eventId: 3, bandId: 2, date: '2030-09-16', startTime: '18:00', endTime: '19:00', timezone: 'America/New_York', startsAt: '2030-09-16T22:00:00.000Z', endsAt: '2030-09-16T23:00:00.000Z' }),
    event({ eventId: 4, bandId: 2, date: '2030-09-17', startTime: '01:00', endTime: '02:00', timezone: 'Asia/Tokyo', startsAt: '2030-09-16T16:00:00.000Z', endsAt: '2030-09-16T17:00:00.000Z' }),
    event({ eventId: 5, bandId: 2, date: '2030-09-16', startTime: '12:00', endTime: '13:00', timezone: 'UTC', startsAt: '2030-09-16T12:00:00.000Z', endsAt: '2030-09-16T13:00:00.000Z' }),
  ]
  const grouped = groupEvents(crossZone, crossZoneNow)
  expect(grouped.upcoming.map((group) => [group.date, group.events.map((item) => item.eventId)]))
    .toEqual([['2030-09-16', [5]], ['2030-09-17', [4]], ['2030-09-16', [3]]])
})

it.each(['America/Los_Angeles', 'Pacific/Kiritimati', 'UTC'])('formats the stored detail date without a day shift in %s', (timezone) => {
  vi.stubEnv('TZ', timezone)
  try {
    expect(formatEventDate('2026-10-01')).toBe('1 October 2026')
    expect(formatEventDate('2024-02-29')).toBe('29 February 2024')
    expect(formatEventDate('0100-10-01')).toBe('1 October 0100')
    expect(formatEventDate('2026-02-29')).toBeNull()
  } finally { vi.unstubAllEnvs() }
})

it('uses canonical startsAt instants for editability, classification, and exact-start boundaries', () => {
  const canonical = event({
    date: '2030-09-16',
    startTime: '15:05',
    endTime: '16:35',
    timezone: 'UTC',
    startsAt: '2026-10-01T10:00:00.000Z',
    endsAt: '2026-10-01T11:30:00.000Z',
  })
  const oneMsBefore = new Date('2026-10-01T09:59:59.999Z')
  const exactStart = new Date('2026-10-01T10:00:00.000Z')
  expect(eventStartInstant(canonical).toISOString()).toBe('2026-10-01T10:00:00.000Z')
  expect(classifyEvent(canonical, oneMsBefore)).toBe('upcoming')
  expect(isEventEditable(canonical, oneMsBefore)).toBe(true)
  expect(nextStartBoundary([canonical], oneMsBefore).toISOString()).toBe('2026-10-01T10:00:00.000Z')
  expect(classifyEvent(canonical, exactStart)).toBe('past')
  expect(isEventEditable(canonical, exactStart)).toBe(false)
  expect(nextStartBoundary([canonical], exactStart)).toBeNull()
})

import { afterEach, expect, it, vi } from 'vitest'
import { changedEventValues, detectBrowserTimezone, emptyEventValues, normalizeEventValues, validateEventValues } from '../features/events/eventForm.js'
import {
  applyDefaultLineupToSlots,
  createEmptyLineupSlot,
  createTemplateLineupSlots,
  eligibleMembersForSlot,
  MAX_LINEUP_SLOTS,
  normalizeLineupSlots,
  validateLineupSlots,
} from '../features/events/lineupForm.js'

const future = { name: '  Practice  ', type: 'rehearsal', date: '2030-09-16', startTime: '15:05', endTime: '16:35', timezone: ' UTC ', location: '  Studio  ', description: '  Bring charts.  ' }

it('normalizes the complete event creation body', () => {
  expect(normalizeEventValues(future)).toEqual({
    name: 'Practice', type: 'rehearsal', date: '2030-09-16', startTime: '15:05', endTime: '16:35', timezone: 'UTC', location: 'Studio', description: 'Bring charts.',
  })
  expect(normalizeEventValues({ ...future, description: '   ' }).description).toBeNull()
})

it('builds an edit body from only normalized changed values', () => {
  expect(changedEventValues({ ...future, name: 'Practice', location: '  Hall  ', description: ' ' }, future)).toEqual({
    location: 'Hall', description: null,
  })
})

it('requires deliberate valid local schedule values', () => {
  expect(validateEventValues(emptyEventValues, new Date('2026-01-01T00:00:00Z'))).toMatchObject({
    name: expect.any(String), type: expect.any(String), date: expect.any(String), startTime: expect.any(String), endTime: expect.any(String), timezone: expect.any(String), location: expect.any(String),
  })
  expect(validateEventValues({ ...future, endTime: '15:05' }, new Date('2026-01-01T00:00:00Z')).endTime).toMatch(/later/)
  expect(validateEventValues({ ...future, date: '2020-01-01' }, new Date('2026-01-01T00:00:00Z')).startTime).toMatch(/future/)
  expect(validateEventValues({ ...future, date: '2030-03-10', startTime: '01:30', endTime: '02:30', timezone: 'America/New_York' }, new Date('2026-01-01T00:00:00Z')).endTime).toMatch(/does not exist/)
})

const DateTimeFormat = Intl.DateTimeFormat
afterEach(() => vi.restoreAllMocks())

it.each(['America/New_York', 'UTC', undefined, '', 'Not/AZone', 'GMT', 42])('validates detected browser timezone %s against the existing contract', (timezone) => {
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...args) {
    return args.length ? new DateTimeFormat(...args) : { resolvedOptions: () => ({ timeZone: timezone }) }
  })
  expect(detectBrowserTimezone()).toBe(['America/New_York', 'UTC'].includes(timezone) ? timezone : '')
})

it('treats throwing detection as failure without substituting UTC', () => {
  vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(() => { throw new Error('Unavailable') })
  expect(detectBrowserTimezone()).toBe('')
})

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const instruments = [{ instrumentId: 10, name: 'Guitar' }, { instrumentId: 11, name: 'Drums' }]
const members = [
  { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [10] },
  { userId: 18, username: 'sam', firstName: 'Sam', lastName: 'Lee', role: 'member', instrumentIds: [10, 11] },
  { userId: 19, username: 'pat', firstName: 'Pat', lastName: 'Kim', role: 'member', instrumentIds: [11] },
]

it('initializes template rows with empty musicians, source templateSlotId, and unique UUID clientKeys', () => {
  const rows = createTemplateLineupSlots([
    { slotId: 22, instrumentId: 11, label: 'Drums', position: 1 },
    { slotId: 21, instrumentId: 10, label: 'Lead Guitar', position: 0 },
  ])
  expect(rows).toHaveLength(2)
  expect(rows.map((row) => ({ templateSlotId: row.templateSlotId, instrumentId: row.instrumentId, label: row.label, userId: row.userId }))).toEqual([
    { templateSlotId: 21, instrumentId: '10', label: 'Lead Guitar', userId: '' },
    { templateSlotId: 22, instrumentId: '11', label: 'Drums', userId: '' },
  ])
  expect(rows[0].clientKey).toMatch(uuidPattern)
  expect(rows[1].clientKey).toMatch(uuidPattern)
  expect(rows[0].clientKey).not.toBe(rows[1].clientKey)
})

it('filters eligible members per instrument, requires leader eligibility, and excludes users selected elsewhere', () => {
  const rows = createTemplateLineupSlots([
    { slotId: 21, instrumentId: 10, label: 'Guitar 1', position: 0 },
    { slotId: 22, instrumentId: 10, label: 'Guitar 2', position: 1 },
    { slotId: 23, instrumentId: 11, label: 'Drums', position: 2 },
  ])
  rows[0].userId = '18'
  expect(eligibleMembersForSlot(members, rows, rows[1]).map((member) => member.userId)).toEqual([17])
  expect(eligibleMembersForSlot(members, rows, rows[2]).map((member) => member.userId)).toEqual([19])
})

it('maps surviving template slots when applying default and leaves extra custom slots empty', () => {
  const rows = [
    ...createTemplateLineupSlots([
      { slotId: 21, instrumentId: 10, label: 'Guitar', position: 0 },
      { slotId: 22, instrumentId: 11, label: 'Drums', position: 1 },
    ]),
    { ...createEmptyLineupSlot(), instrumentId: '10', label: 'Acoustic', userId: '17' },
  ]
  const applied = applyDefaultLineupToSlots(rows, {
    version: 1,
    isApplicable: true,
    invalidReasons: [],
    assignments: [{ slotId: 21, userId: 17 }, { slotId: 22, userId: 19 }, { slotId: 99, userId: 18 }],
  }, members)
  expect(applied.map((row) => row.userId)).toEqual(['17', '19', ''])
})

it('enforces slot bounds, duplicates, eligibility, and exact write slot normalization', () => {
  expect(validateLineupSlots([], instruments, members).lineupError).toMatch(/at least 1/i)
  const fiftyOne = Array.from({ length: MAX_LINEUP_SLOTS + 1 }, () => ({
    ...createEmptyLineupSlot(), instrumentId: '10', label: 'Guitar',
  }))
  expect(validateLineupSlots(fiftyOne, instruments, members).lineupError).toMatch(/at most 50/i)

  const duplicateRows = createTemplateLineupSlots([
    { slotId: 21, instrumentId: 10, label: 'Guitar', position: 0 },
    { slotId: 22, instrumentId: 11, label: 'Drums', position: 1 },
  ])
  duplicateRows[0].userId = '18'
  duplicateRows[1].userId = '18'
  expect(validateLineupSlots(duplicateRows, instruments, members).slotErrors[duplicateRows[1].key]?.user).toMatch(/only one slot/i)

  const ineligibleRows = createTemplateLineupSlots([{ slotId: 22, instrumentId: 11, label: 'Drums', position: 0 }])
  ineligibleRows[0].userId = '17'
  expect(validateLineupSlots(ineligibleRows, instruments, members).slotErrors[ineligibleRows[0].key]?.user).toMatch(/not eligible/i)

  const normalized = normalizeLineupSlots([
    { ...duplicateRows[0], label: '  Lead Guitar  ', userId: '17' },
    { ...createEmptyLineupSlot(), instrumentId: '11', label: '  Drums  ', userId: '' },
  ])
  expect(normalized).toEqual([
    { clientKey: duplicateRows[0].clientKey, templateSlotId: 21, instrumentId: 10, label: 'Lead Guitar', userId: 17 },
    { clientKey: expect.stringMatching(uuidPattern), templateSlotId: null, instrumentId: 11, label: 'Drums', userId: null },
  ])
  expect(Object.keys(normalized[0])).not.toContain('invitation')
})

import { afterEach, expect, it, vi } from 'vitest'
import { changedEventValues, classifyScheduleEdit, detectBrowserTimezone, emptyEventValues, normalizeEventValues, validateEventValues } from '../features/events/eventForm.js'
import {
  applyDefaultLineupToSlots,
  createEmptyLineupSlot,
  createEventLineupSlots,
  createTemplateLineupSlots,
  eligibleMembersForSlot,
  grandfatheredMemberForSlot,
  isGrandfatheredAssignment,
  isRetainedAssignment,
  MAX_LINEUP_SLOTS,
  normalizeLineupSlots,
  summarizeLineupChanges,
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

it('classifies end-time, timezone-shift, timezone-alias, and non-time edits accurately', () => {
  const originalEvent = {
    startsAt: '2030-09-16T15:05:00.000Z',
    endsAt: '2030-09-16T16:35:00.000Z',
  }
  expect(classifyScheduleEdit(future, future, originalEvent)).toBe('none')
  expect(classifyScheduleEdit({ ...future, location: 'Main Hall' }, future, originalEvent)).toBe('detail_only')
  expect(classifyScheduleEdit({ ...future, endTime: '17:00' }, future, originalEvent)).toBe('reconfirm')
  expect(classifyScheduleEdit({ ...future, timezone: 'America/New_York' }, future, originalEvent)).toBe('reconfirm')
  expect(classifyScheduleEdit({ ...future, timezone: 'Etc/UTC' }, future, originalEvent)).toBe('timezone_alias')
  expect(classifyScheduleEdit({ ...future, timezone: 'Not/AZone' }, future, originalEvent)).toBe('invalid_time')
})

it('loads event slots with stable slotIds, immutable provenance, grandfathered eligibility, and pending change summaries', () => {
  const loaded = createEventLineupSlots([
    {
      slotId: 301,
      templateSlotId: 21,
      instrumentId: 10,
      instrumentName: 'Guitar',
      label: 'Lead Guitar',
      position: 0,
      invitation: {
        invitationId: 701,
        userId: 19,
        username: 'pat',
        firstName: 'Pat',
        lastName: 'Kim',
        status: 'accepted',
        respondedAt: '2026-01-01T00:00:00.000Z',
      },
    },
    {
      slotId: 302,
      templateSlotId: null,
      instrumentId: 11,
      instrumentName: 'Drums',
      label: 'Drums',
      position: 1,
      invitation: null,
    },
  ])

  expect(isRetainedAssignment(loaded[0])).toBe(true)
  expect(isGrandfatheredAssignment(loaded[0], members)).toBe(true)
  expect(grandfatheredMemberForSlot(members, loaded, loaded[0])?.userId).toBe(19)
  expect(validateLineupSlots(loaded, instruments, members).slotErrors).toEqual({})

  // Changing the slot instrument breaks grandfathered retention and requires current eligibility.
  const instrumentChanged = [{ ...loaded[0], instrumentId: '11' }, loaded[1]]
  expect(isRetainedAssignment(instrumentChanged[0])).toBe(false)
  expect(isGrandfatheredAssignment(instrumentChanged[0], members)).toBe(false)

  // Moving Pat to a new slot on Guitar is not retained and fails eligibility.
  const movedToNewSlot = [
    { ...loaded[0], userId: '' },
    { ...createEmptyLineupSlot(), instrumentId: '10', label: 'Guitar 2', userId: '19' },
  ]
  expect(validateLineupSlots(movedToNewSlot, instruments, members).slotErrors[movedToNewSlot[1].key]?.user).toMatch(/not eligible/i)

  const replaced = [
    { ...loaded[0], userId: '17' },
    { ...createEmptyLineupSlot(), instrumentId: '11', label: 'Percussion', userId: '18' },
  ]
  const normalized = normalizeLineupSlots(replaced)
  expect(normalized).toEqual([
    { slotId: 301, templateSlotId: 21, instrumentId: 10, label: 'Lead Guitar', userId: 17 },
    { clientKey: replaced[1].clientKey, templateSlotId: null, instrumentId: 11, label: 'Percussion', userId: 18 },
  ])
  expect(normalized[0]).not.toHaveProperty('clientKey')
  expect(normalized[0]).not.toHaveProperty('invitation')
  expect(normalized[0]).not.toHaveProperty('issuedInvitation')

  const summary = summarizeLineupChanges(replaced, loaded, members, instruments)
  expect(summary.some((item) => /Remove empty slot “Drums”/.test(item))).toBe(true)
  expect(summary.some((item) => /Pending replacement.*Pat Kim.*Alex Rivera/.test(item))).toBe(true)
  expect(summary.some((item) => /Pending invitation.*Sam Lee/.test(item))).toBe(true)
})

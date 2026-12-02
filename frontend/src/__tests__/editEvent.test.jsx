// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { eventKeys } from '../features/bands/queries.js'
import { resolveLocalDateTime } from '../features/events/schedule.js'

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera', email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: '2026-01-01T00:00:00.000Z', pending_email: null, created_at: 'opaque' }

const defaultMembers = [
  { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1, 2] },
  { userId: 18, username: 'sam', firstName: 'Sam', lastName: 'Lee', role: 'member', instrumentIds: [1] },
  { userId: 19, username: 'pat', firstName: 'Pat', lastName: 'Kim', role: 'member', instrumentIds: [2] },
]

const band = (role = 'leader', overrides = {}) => ({
  bandId: 2,
  name: 'The Waves',
  currentUserRole: role,
  version: 3,
  instruments: [
    { instrumentId: 1, name: 'Guitar' },
    { instrumentId: 2, name: 'Drums' },
  ],
  instrumentation: [
    { slotId: 10, instrumentId: 1, label: 'Band Template Guitar', position: 0 },
    { slotId: 11, instrumentId: 2, label: 'Band Template Drums', position: 1 },
  ],
  defaultLineup: null,
  isActive: true,
  createdAt: 'opaque',
  members: defaultMembers,
  ...overrides,
})

const defaultSlots = [
  {
    slotId: 101,
    templateSlotId: 10,
    instrumentId: 1,
    instrumentName: 'Guitar',
    label: 'Lead Guitar',
    position: 0,
    invitation: {
      invitationId: 501,
      userId: 18,
      username: 'sam',
      firstName: 'Sam',
      lastName: 'Lee',
      status: 'accepted',
      respondedAt: '2026-01-02T00:00:00.000Z',
    },
  },
  {
    slotId: 102,
    templateSlotId: 11,
    instrumentId: 2,
    instrumentName: 'Drums',
    label: 'Drums',
    position: 1,
    invitation: null,
  },
]

const event = (changes = {}) => {
  const base = {
    eventId: 8,
    bandId: 2,
    name: 'Practice',
    type: 'rehearsal',
    date: '2030-09-16',
    startTime: '15:05',
    endTime: '16:35',
    timezone: 'UTC',
    location: 'Studio',
    description: null,
    version: 1,
    hideFromUninvited: false,
    slots: defaultSlots,
    myInvitationId: null,
    canManage: true,
    canRespond: false,
    createdByUserId: 17,
    isActive: true,
    createdAt: 'opaque',
    updatedAt: 'opaque',
    ...changes,
  }
  const startsAt = changes.startsAt ?? resolveLocalDateTime(base.date, base.startTime, base.timezone)?.toISOString() ?? '2030-09-16T15:05:00.000Z'
  const endsAt = changes.endsAt ?? resolveLocalDateTime(base.date, base.endTime, base.timezone)?.toISOString() ?? '2030-09-16T16:35:00.000Z'
  return { ...base, startsAt, endsAt }
}

const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status, details) => new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status })
const deferred = () => { let resolve; return { promise: new Promise((done) => { resolve = done }), resolve } }
const fetchMock = vi.fn()
let clients, role, bandDetail, detail, patch

function mount(entry = '/bands/2/events/8/edit') {
  const client = createBandosQueryClient(); clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: [entry] })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { client, router }
}

beforeEach(() => {
  clients = []
  role = 'leader'
  bandDetail = null
  detail = event()
  patch = () => json({ event: event({ name: 'Updated practice', version: 2 }) })
  fetchMock.mockReset().mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return json({ bands: [bandDetail ?? band(role)] })
    if (path === '/bands/2') return json({ band: bandDetail ?? band(role) })
    if (path === '/bands/2/events/8') {
      return options.method === 'PATCH'
        ? patch(JSON.parse(options.body), options.headers)
        : detail instanceof Response ? detail.clone() : json({ event: detail })
    }
    if (path === '/bands/2/events') return json({ events: detail instanceof Response ? [] : [detail] })
    throw new Error(`Unexpected request ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); clients.forEach((client) => client.clear()); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('lets a leader save one changed normalized field without sending slots and opens updated detail', async () => {
  detail = event({ timezone: 'America/New_York' })
  const DateTimeFormat = Intl.DateTimeFormat
  const timezoneSpy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...args) {
    return args.length ? new DateTimeFormat(...args) : { resolvedOptions: () => ({ timeZone: 'Asia/Tokyo' }) }
  })
  const waiting = deferred(); patch = () => waiting.promise
  const { client, router } = mount()
  expect(await screen.findByDisplayValue('Practice')).toBeInTheDocument()
  expect(screen.getByLabelText('Timezone')).toHaveValue('America/New_York')
  expect(document.querySelector('datalist')).toBeInTheDocument()
  expect(screen.getByText(/Search for a timezone/)).toBeInTheDocument()
  expect(timezoneSpy.mock.calls.filter((args) => args.length === 0)).toHaveLength(0)
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  await userEvent.clear(screen.getByLabelText('Name'))
  await userEvent.type(screen.getByLabelText('Name'), '  Updated practice  ')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  fireEvent.submit(screen.getByRole('button', { name: 'Saving changes…' }).closest('form'))
  const patches = fetchMock.mock.calls.filter(([, options]) => options.method === 'PATCH')
  expect(patches).toHaveLength(1)
  expect(new Headers(patches[0][1].headers).get('Idempotency-Key')).toMatch(uuidPattern)
  expect(JSON.parse(patches[0][1].body)).toEqual({ expectedVersion: 1, name: 'Updated practice' })
  detail = event({ name: 'Updated practice', timezone: 'America/New_York', version: 2 })
  await act(async () => waiting.resolve(json({ event: detail })))
  await screen.findByRole('heading', { name: 'Updated practice' })
  expect(router.state.location.pathname).toBe('/bands/2/events/8')
  expect(screen.getByRole('status')).toHaveTextContent('Event saved.')
  expect(client.getQueryData(eventKeys.detail(2, 8)).name).toBe('Updated practice')
})

it('keeps members out of the direct route and refreshes read-only detail on EVENT_STARTED even for future proposed times', async () => {
  role = 'member'; detail = event({ canManage: false })
  const { router } = mount()
  await screen.findByRole('heading', { name: 'Practice' })
  expect(router.state.location.pathname).toBe('/bands/2/events/8')
  expect(screen.getByRole('status')).toHaveTextContent('Only band leaders can edit events.')
  cleanup()

  role = 'leader'
  detail = event({ canManage: true })
  patch = () => {
    detail = event({ date: '2020-09-16', startTime: '15:05', endTime: '16:35', timezone: 'UTC', canManage: true })
    return failure('EVENT_STARTED', 409)
  }
  const second = mount()
  await screen.findByDisplayValue('Practice')
  await userEvent.clear(screen.getByLabelText('Date'))
  await userEvent.type(screen.getByLabelText('Date'), '2031-10-10')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByRole('heading', { name: 'Practice' })
  expect(second.router.state.location.pathname).toBe('/bands/2/events/8')
  expect(screen.getByRole('status')).toHaveTextContent(/can no longer be edited/)
  expect(second.client.getQueryData(eventKeys.detail(2, 8)).date).toBe('2020-09-16')
})

it('does not submit invalid edits and maps backend field and slot errors without losing draft', async () => {
  patch = () => failure('VALIDATION_ERROR', 400, [
    { field: 'location', message: 'Server location error.' },
    { field: 'slots.0.userId', message: 'Musician is not eligible for this instrument.' },
  ])
  mount(); await screen.findByDisplayValue('Practice')
  await userEvent.clear(screen.getByLabelText('Location'))
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('Enter a location.')).toBeInTheDocument()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'PATCH')).toHaveLength(0)

  await userEvent.type(screen.getByLabelText('Location'), 'Hall')
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText('Server location error.')).toBeInTheDocument()
  expect(screen.getByText('Musician is not eligible for this instrument.')).toBeInTheDocument()
  expect(screen.getByLabelText('Location')).toHaveValue('Hall')
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('17')
  expect(screen.getByText(/Currently issued: Sam Lee \(@sam\) — Accepted/)).toBeInTheDocument()
})

it('stages replacement/removal privately, preserves snapshot/provenance, and handles cancel, failure, and success', async () => {
  // Band template has different labels than event snapshot; event snapshot must be preserved.
  bandDetail = band('leader', {
    instrumentation: [{ slotId: 99, instrumentId: 2, label: 'Changed Template Only', position: 0 }],
  })
  const first = mount()
  expect(await screen.findByLabelText('Slot 1 label')).toHaveValue('Lead Guitar')
  expect(screen.getByLabelText('Slot 2 label')).toHaveValue('Drums')
  expect(screen.getByText(/Currently issued: Sam Lee \(@sam\) — Accepted/)).toBeInTheDocument()

  // Stage a replacement and verify nothing is sent yet and old issued identity stays visible.
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')
  expect(screen.getByText(/Currently issued: Sam Lee \(@sam\) — Accepted/)).toBeInTheDocument()
  expect(screen.getAllByText(/Pending replacement: will retire Sam Lee \(@sam\)’s issued invitation \(Accepted\) and send a new Pending invitation to Alex Rivera \(@alex\) on save\./)).toHaveLength(2)
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'PATCH')).toHaveLength(0)

  // Cancel discards local staged edits without PATCH.
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  const unsavedDialog = await screen.findByRole('dialog')
  await userEvent.click(within(unsavedDialog).getByRole('button', { name: 'Discard changes' }))
  await screen.findByRole('heading', { name: 'Practice' })
  expect(first.router.state.location.pathname).toBe('/bands/2/events/8')
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'PATCH')).toHaveLength(0)
  cleanup()

  // Remount: test failure keeps draft/issued identity, then success sends exact keyed PATCH.
  let attempts = 0
  patch = (body) => {
    attempts += 1
    if (attempts === 1) return failure('INTERNAL_ERROR', 500)
    const updatedEvent = event({
      version: 2,
      hideFromUninvited: body.hideFromUninvited,
      slots: [
        {
          slotId: 101,
          templateSlotId: 10,
          instrumentId: 1,
          instrumentName: 'Guitar',
          label: 'Lead Guitar',
          position: 0,
          invitation: {
            invitationId: 502,
            userId: 17,
            username: 'alex',
            firstName: 'Alex',
            lastName: 'Rivera',
            status: 'pending',
            respondedAt: null,
          },
        },
        {
          slotId: 103,
          templateSlotId: null,
          instrumentId: 2,
          instrumentName: 'Drums',
          label: 'Percussion',
          position: 1,
          invitation: {
            invitationId: 503,
            userId: 19,
            username: 'pat',
            firstName: 'Pat',
            lastName: 'Kim',
            status: 'pending',
            respondedAt: null,
          },
        },
      ],
    })
    detail = updatedEvent
    return json({ event: updatedEvent })
  }

  const second = mount()
  await screen.findByDisplayValue('Lead Guitar')
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')
  await userEvent.click(screen.getByRole('button', { name: 'Remove Drums' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add slot' }))
  await userEvent.selectOptions(screen.getByLabelText('Slot 2 instrument'), '2')
  await userEvent.clear(screen.getByLabelText('Slot 2 label'))
  await userEvent.type(screen.getByLabelText('Slot 2 label'), 'Percussion')
  await userEvent.selectOptions(screen.getByLabelText('Slot 2 musician'), '19')
  await userEvent.click(screen.getByLabelText('Hide from uninvited band members'))

  expect(screen.getByText(/Remove empty slot “Drums” on save\./)).toBeInTheDocument()
  expect(screen.getByText(/Visibility: will hide this event from uninvited band members on save\./)).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  expect(await screen.findByText(/We couldn’t confirm the save\./)).toBeInTheDocument()
  // Old issued invitation is still preserved after failure.
  expect(screen.getByText(/Currently issued: Sam Lee \(@sam\) — Accepted/)).toBeInTheDocument()

  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByRole('heading', { name: 'Practice' })
  const patches = fetchMock.mock.calls.filter(([, options]) => options.method === 'PATCH')
  expect(patches).toHaveLength(2)
  expect(new Headers(patches[1][1].headers).get('Idempotency-Key')).toBe(
    new Headers(patches[0][1].headers).get('Idempotency-Key'),
  )
  expect(patches[1][1].body).toBe(patches[0][1].body)
  const sentBody = JSON.parse(patches[1][1].body)
  expect(sentBody).toEqual({
    expectedVersion: 1,
    hideFromUninvited: true,
    slots: [
      { slotId: 101, templateSlotId: 10, instrumentId: 1, label: 'Lead Guitar', userId: 17 },
      { clientKey: expect.stringMatching(uuidPattern), templateSlotId: null, instrumentId: 2, label: 'Percussion', userId: 19 },
    ],
  })
  expect(sentBody.slots[0]).not.toHaveProperty('clientKey')
  expect(sentBody.slots[0]).not.toHaveProperty('invitation')
  expect(second.client.getQueryData(eventKeys.detail(2, 8)).slots[0].invitation.invitationId).toBe(502)
  expect(second.client.getQueryData(eventKeys.detail(2, 8)).slots[0].invitation.status).toBe('pending')
})

it('retains grandfathered assignments with a label and enforces eligibility when changing instrument', async () => {
  // Sam lost Guitar (1) eligibility, but remains issued on slot 101.
  bandDetail = band('leader', {
    members: [
      { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1, 2] },
      { userId: 18, username: 'sam', firstName: 'Sam', lastName: 'Lee', role: 'member', instrumentIds: [] },
      { userId: 19, username: 'pat', firstName: 'Pat', lastName: 'Kim', role: 'member', instrumentIds: [2] },
    ],
  })
  mount()
  await screen.findByDisplayValue('Lead Guitar')
  expect(screen.getByText(/Grandfathered assignment: no longer eligible for this instrument/)).toBeInTheDocument()
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('18')

  // Unrelated edit succeeds without requiring replacement.
  await userEvent.clear(screen.getByLabelText('Location'))
  await userEvent.type(screen.getByLabelText('Location'), 'Room B')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  await screen.findByRole('heading', { name: 'Updated practice' })
  cleanup()

  // Changing the slot instrument clears the ineligible grandfathered musician.
  mount()
  await screen.findByDisplayValue('Lead Guitar')
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 instrument'), '2')
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('')
  expect(screen.queryByText(/Grandfathered assignment/)).not.toBeInTheDocument()
})

it('shows accurate reconfirmation feedback for end time, timezone shift, timezone alias, and location edits', async () => {
  mount()
  await screen.findByDisplayValue('Practice')

  // Location-only edit retains responses.
  await userEvent.clear(screen.getByLabelText('Location'))
  await userEvent.type(screen.getByLabelText('Location'), 'Main Hall')
  expect(screen.getByText(/Non-time detail edits retain existing invitation responses/)).toBeInTheDocument()

  // Reset location, test representation-only timezone alias (UTC -> Etc/UTC).
  await userEvent.clear(screen.getByLabelText('Location'))
  await userEvent.type(screen.getByLabelText('Location'), 'Studio')
  await userEvent.clear(screen.getByLabelText('Timezone'))
  await userEvent.type(screen.getByLabelText('Timezone'), 'Etc/UTC')
  expect(screen.getByText(/This timezone alias keeps the same local time and scheduled instants\. Existing responses will be retained/)).toBeInTheDocument()

  // Timezone shift resets Accepted to Pending and preserves Declined.
  await userEvent.clear(screen.getByLabelText('Timezone'))
  await userEvent.type(screen.getByLabelText('Timezone'), 'America/New_York')
  expect(screen.getByText(/will reset Accepted invitations to Pending.*Declined invitations stay Declined/)).toBeInTheDocument()

  // End time change alone also requires reconfirmation.
  await userEvent.clear(screen.getByLabelText('Timezone'))
  await userEvent.type(screen.getByLabelText('Timezone'), 'UTC')
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '17:00' } })
  expect(screen.getByText(/will reset Accepted invitations to Pending.*Declined invitations stay Declined/)).toBeInTheDocument()
})

it('requires explicit reload on STALE_VERSION and discards stale edits only when confirmed', async () => {
  patch = () => failure('STALE_VERSION', 409)
  mount()
  await screen.findByDisplayValue('Practice')
  await userEvent.clear(screen.getByLabelText('Location'))
  await userEvent.type(screen.getByLabelText('Location'), 'Stale draft room')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))

  expect(await screen.findByText(/Reloading will discard your unsaved changes/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'PATCH')).toHaveLength(1)

  detail = event({ version: 2, location: 'Authoritative room' })
  await userEvent.click(screen.getByRole('button', { name: 'Reload latest' }))
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes and reload' }))
  expect(await screen.findByDisplayValue('Authoritative room')).toBeInTheDocument()
})

it('closes details and lineup editing locally at stored start without a session heartbeat', async () => {
  const { client, router } = mount()
  await screen.findByDisplayValue('Practice')
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Unsaved edit' } })

  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-10-01T09:59:59.000Z'))
  try {
    const imminent = event({
      date: '2026-10-01',
      startTime: '10:00',
      endTime: '11:00',
      timezone: 'UTC',
      startsAt: '2026-10-01T10:00:00.000Z',
      endsAt: '2026-10-01T11:00:00.000Z',
    })
    detail = imminent
    act(() => client.setQueryData(eventKeys.detail(2, 8), imminent))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })

    const sessionCallsBefore = fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/users/me')).length
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })

    expect(router.state.location.pathname).toBe('/bands/2/events/8')
    expect(screen.getByRole('status')).toHaveTextContent(/can no longer be edited/)
    const sessionCallsAfter = fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/users/me')).length
    expect(sessionCallsAfter).toBe(sessionCallsBefore)
  } finally {
    vi.useRealTimers()
  }
})

it('offers a retry when the edit route cannot load the event', async () => {
  detail = failure('VALIDATION_ERROR', 400)
  mount()
  expect(await screen.findByText('We couldn’t load this event.')).toBeInTheDocument()
  expect(screen.queryByRole('form')).not.toBeInTheDocument()
  detail = event()
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  expect(await screen.findByDisplayValue('Practice')).toBeInTheDocument()
})

it('leaves a dirty edit when a background read confirms the event is gone', async () => {
  const { client, router } = mount()
  await screen.findByDisplayValue('Practice')
  await userEvent.clear(screen.getByLabelText('Name'))
  await userEvent.type(screen.getByLabelText('Name'), 'My draft')
  detail = failure('EVENT_NOT_FOUND', 404)
  await act(() => client.invalidateQueries({ queryKey: eventKeys.detail(2, 8) }))
  expect(await screen.findByRole('heading', { name: 'This event is no longer available.' })).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/bands/2/events/8')
  expect(screen.queryByRole('dialog', { name: 'Discard your unsaved changes?' })).not.toBeInTheDocument()
})

it('leaves a dirty edit when a background read shows the event has started', async () => {
  const { client, router } = mount()
  await screen.findByDisplayValue('Practice')
  await userEvent.clear(screen.getByLabelText('Name'))
  await userEvent.type(screen.getByLabelText('Name'), 'My draft')
  detail = event({ date: '2020-09-16' })
  await act(() => client.invalidateQueries({ queryKey: eventKeys.detail(2, 8) }))
  expect(await screen.findByText('This event has already started and can no longer be edited.')).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/bands/2/events/8')
  expect(screen.queryByRole('dialog', { name: 'Discard your unsaved changes?' })).not.toBeInTheDocument()
})

it.each([
  ['LEADER_REQUIRED', 403, 'Only band leaders can edit events.'],
  ['BAND_NOT_FOUND', 404, 'This band is no longer available'],
  ['AUTHENTICATION_REQUIRED', 401, 'Login'],
])('uses established recovery for %s', async (code, status, destination) => {
  patch = () => { if (code === 'LEADER_REQUIRED') { role = 'member'; detail = event({ canManage: false }) } return failure(code, status) }
  const { router } = mount()
  await screen.findByDisplayValue('Practice')
  await userEvent.clear(screen.getByLabelText('Name'))
  await userEvent.type(screen.getByLabelText('Name'), 'Updated practice')
  await userEvent.click(screen.getByRole('button', { name: 'Save changes' }))
  if (code === 'LEADER_REQUIRED') {
    expect(await screen.findByText(destination)).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/bands/2/events/8')
  } else {
    expect(await screen.findByRole('heading', { name: destination })).toBeInTheDocument()
  }
})

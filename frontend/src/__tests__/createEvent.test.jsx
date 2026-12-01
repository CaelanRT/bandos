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

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera', email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: null, pending_email: null, created_at: 'opaque' }
const defaultMembers = [
  { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1] },
  { userId: 18, username: 'sam', firstName: 'Sam', lastName: 'Lee', role: 'member', instrumentIds: [1, 2] },
  { userId: 19, username: 'pat', firstName: 'Pat', lastName: 'Kim', role: 'member', instrumentIds: [2] },
]
const baseBand = (role = 'leader', overrides = {}) => ({
  bandId: 2,
  name: 'The Waves',
  currentUserRole: role,
  version: 1,
  instruments: [{ instrumentId: 1, name: 'Guitar' }],
  instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }],
  defaultLineup: null,
  isActive: true,
  createdAt: 'opaque',
  members: [],
  ...overrides,
})
const baseEvent = (overrides = {}) => ({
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
  startsAt: '2030-09-16T15:05:00.000Z',
  endsAt: '2030-09-16T16:35:00.000Z',
  slots: [
    {
      slotId: 31,
      templateSlotId: 1,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Guitar',
      position: 0,
      invitation: null,
    },
  ],
  myInvitationId: null,
  canManage: true,
  canRespond: false,
  createdByUserId: 17,
  isActive: true,
  createdAt: 'opaque',
  updatedAt: 'opaque',
  ...overrides,
})
const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status, details) => new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status })
const deferred = () => { let resolve; return { promise: new Promise((done) => { resolve = done }), resolve } }
const fetchMock = vi.fn()
const DateTimeFormat = Intl.DateTimeFormat
let clients, role, bandOverrides, eventResponse, post, postInstrument, permissionCheckFails, browserTimezone, timezoneSpy

function mount(entry = '/bands/2/events/new') {
  const client = createBandosQueryClient()
  // Keep query retries without racing the default one-second assertion timeout.
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } })
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: [entry] })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { client, router }
}
async function fill() {
  await userEvent.type(await screen.findByLabelText('Name'), '  Practice  ')
  await userEvent.selectOptions(screen.getByLabelText('Type'), 'rehearsal')
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: '2030-09-16' } })
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: '15:05' } })
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: '16:35' } })
  await userEvent.type(screen.getByLabelText('Location'), '  Studio  ')
}
beforeEach(() => {
  browserTimezone = 'UTC'
  timezoneSpy = vi.spyOn(Intl, 'DateTimeFormat').mockImplementation(function (...args) {
    if (args.length) return new DateTimeFormat(...args)
    if (browserTimezone instanceof Error) throw browserTimezone
    return { resolvedOptions: () => ({ timeZone: browserTimezone }) }
  })
  clients = []
  role = 'leader'
  bandOverrides = {}
  eventResponse = baseEvent()
  permissionCheckFails = false
  post = () => json({ event: eventResponse }, 201)
  postInstrument = () => failure('INTERNAL_ERROR', 500)
  fetchMock.mockReset().mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return permissionCheckFails ? failure('INTERNAL_ERROR', 503) : json({ bands: [baseBand(role, bandOverrides)] })
    if (path === '/bands/2') return permissionCheckFails ? failure('INTERNAL_ERROR', 503) : json({ band: baseBand(role, bandOverrides) })
    if (path === '/bands/2/instruments' && options.method === 'POST') return postInstrument(options)
    if (path === '/bands/2/events') return options.method === 'POST' ? post(options) : json({ events: [] })
    if (path === '/bands/2/events/8') return json({ event: eventResponse })
    throw new Error(`Unexpected request ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); clients.forEach((client) => client.clear()); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it.each(['America/New_York', 'UTC'])('submits one normalized local event with detected %s and opens its detail', async (timezone) => {
  browserTimezone = timezone
  const waiting = deferred(); post = () => waiting.promise
  const { client, router } = mount()
  expect(await screen.findByRole('heading', { name: 'Create event' })).toBeInTheDocument()
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Timezone')).not.toBeInTheDocument()
  expect(document.querySelector('datalist')).toBeNull()
  expect(screen.queryByText(/Search for a timezone/)).not.toBeInTheDocument()
  expect(screen.getByLabelText('Hide from uninvited band members')).not.toBeChecked()
  browserTimezone = 'Asia/Tokyo'
  await fill()
  expect(timezoneSpy.mock.calls.filter((args) => args.length === 0)).toHaveLength(1)
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  fireEvent.submit(screen.getByRole('button', { name: 'Saving and sending invitations…' }).closest('form'))
  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')
  expect(posts).toHaveLength(1)
  expect(posts[0][1].headers.get('Idempotency-Key')).toMatch(uuidPattern)
  expect(JSON.parse(posts[0][1].body)).toEqual({
    templateVersion: 1,
    name: 'Practice',
    type: 'rehearsal',
    date: '2030-09-16',
    startTime: '15:05',
    endTime: '16:35',
    timezone,
    location: 'Studio',
    description: null,
    hideFromUninvited: false,
    slots: [
      {
        clientKey: expect.stringMatching(uuidPattern),
        templateSlotId: 1,
        instrumentId: 1,
        label: 'Guitar',
        userId: null,
      },
    ],
  })
  await act(async () => waiting.resolve(json({ event: eventResponse }, 201)))
  await screen.findByRole('heading', { name: 'Practice' })
  expect(router.state.location.pathname).toBe('/bands/2/events/8')
  expect(screen.getByRole('status')).toHaveTextContent('Event created.')
  expect(client.getQueryData(eventKeys.detail(2, 8))).toEqual(eventResponse)
})

it('rejects member direct access and does not submit invalid schedule values', async () => {
  role = 'member'; mount()
  await screen.findByText('Only band leaders can create events.')
  expect(screen.queryByRole('heading', { name: 'Create event' })).not.toBeInTheDocument()
  cleanup(); role = 'leader'; mount()
  await screen.findByRole('heading', { name: 'Create event' })
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  expect(await screen.findByText('Choose a date.')).toBeInTheDocument()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0)
})

it('retains a draft and retries the exact original body, clientKeys, and Idempotency-Key after response loss', async () => {
  post = () => failure('INTERNAL_ERROR', 500)
  mount(); await fill()
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  await screen.findByRole('button', { name: 'Retry same request' })
  expect(screen.queryByRole('button', { name: /Create again/i })).not.toBeInTheDocument()
  expect(screen.getByLabelText('Name')).toHaveValue('  Practice  ')
  expect(screen.getByLabelText('Name')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Save and send invitations', exact: true })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')
  expect(posts).toHaveLength(2)
  expect(posts[1][1].body).toBe(posts[0][1].body)
  expect(JSON.parse(posts[1][1].body).slots[0].clientKey).toBe(JSON.parse(posts[0][1].body).slots[0].clientKey)
  expect(posts[1][1].headers.get('Idempotency-Key')).toBe(posts[0][1].headers.get('Idempotency-Key'))
})

it('maps backend field and slot validation errors without claiming a partial send and protects dirty Cancel navigation', async () => {
  bandOverrides = {
    instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Drums' }],
    instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }],
    members: defaultMembers,
  }
  post = () => failure('VALIDATION_ERROR', 400, [
    { field: 'slots.0.userId', message: 'Musician is not eligible for this instrument' },
  ])
  const { router } = mount(); await fill()
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  const musicianSelect = await screen.findByLabelText('Slot 1 musician')
  expect(musicianSelect).toHaveAccessibleDescription('Musician is not eligible for this instrument')
  expect(musicianSelect).toHaveFocus()
  expect(screen.queryByText(/partially sent|invitations sent/i)).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(router.state.location.pathname).toBe('/bands/2')
})

it.each([
  ['LEADER_REQUIRED', 403, 'Only band leaders can create events.'],
  ['BAND_NOT_FOUND', 404, 'This band is no longer available'],
  ['AUTHENTICATION_REQUIRED', 401, 'Login'],
])('uses established recovery for %s', async (code, status, destination) => {
  post = () => { if (code === 'LEADER_REQUIRED') role = 'member'; return failure(code, status) }
  mount(); await fill()
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  if (code === 'LEADER_REQUIRED') {
    expect(await screen.findByText(destination)).toBeInTheDocument()
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/bands/2'))).toHaveLength(3)
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/bands'))).toHaveLength(3)
  } else expect(await screen.findByRole('heading', { name: destination })).toBeInTheDocument()
})

it('keeps a remounted Create route suppressed after a failed permission check', async () => {
  post = () => { permissionCheckFails = true; return failure('LEADER_REQUIRED', 403) }
  const { router } = mount(); await fill()
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  expect(await screen.findByRole('button', { name: 'Retry permissions' })).toBeInTheDocument()
  await act(() => router.navigate('/bands/2'))
  await screen.findByRole('heading', { name: 'The Waves' })
  await act(() => router.navigate('/bands/2/events/new'))
  expect(await screen.findByRole('button', { name: 'Retry permissions' })).toBeInTheDocument()
  expect(screen.queryByLabelText('Name')).not.toBeInTheDocument()
})

it.each([undefined, 'Not/AZone', new Error('Detection failed')])('blocks failed detection (%s), retains values, and retries without submitting', async (timezone) => {
  browserTimezone = timezone
  const { router } = mount(); await fill()
  expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t detect a supported browser timezone/)
  expect(screen.getByRole('button', { name: 'Save and send invitations', exact: true })).toBeDisabled()
  fireEvent.submit(screen.getByLabelText('Name').closest('form'))
  expect(screen.getByRole('alert')).toHaveFocus()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'Retry timezone detection' }))
  expect(screen.getByRole('alert')).toHaveFocus()
  expect(screen.getByLabelText('Name')).toHaveValue('  Practice  ')
  browserTimezone = 'America/New_York'
  await userEvent.click(screen.getByRole('button', { name: 'Retry timezone detection' }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Date')).toHaveFocus()
  expect(screen.getByLabelText('Date')).toHaveValue('2030-09-16')
  expect(screen.getByLabelText('Start time')).toHaveValue('15:05')
  expect(screen.getByLabelText('End time')).toHaveValue('16:35')
  expect(screen.getByLabelText('Location')).toHaveValue('  Studio  ')
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0)
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  expect(router.state.location.pathname).toBe('/bands/2/events/new')
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  await screen.findByRole('heading', { name: 'Practice' })
  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')
  expect(JSON.parse(posts[0][1].body).timezone).toBe('America/New_York')
})

it.each(['UTC', 'America/New_York', undefined])('keeps an untouched automatically initialized draft pristine (%s)', async (timezone) => {
  browserTimezone = timezone
  const { router } = mount()
  await screen.findByRole('heading', { name: 'Create event' })
  if (!timezone) {
    browserTimezone = 'America/New_York'
    await userEvent.click(screen.getByRole('button', { name: 'Retry timezone detection' }))
  }
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  await screen.findByRole('heading', { name: 'The Waves' })
  expect(router.state.location.pathname).toBe('/bands/2')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('shows server timezone rejection at form level, keeps other errors, and requires deliberate resubmission', async () => {
  post = () => failure('VALIDATION_ERROR', 400, [
    { field: 'timezone', message: 'Server timezone error.' },
    { field: 'location', message: 'Server location error.' },
    { field: 'startTime', message: 'Server start error.' },
  ])
  mount(); await fill()
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  const alert = await screen.findByRole('alert')
  expect(alert).toHaveTextContent('Server timezone error.')
  expect(alert).toHaveFocus()
  expect(screen.getByLabelText('Location')).toHaveAccessibleDescription('Server location error.')
  expect(screen.getByLabelText('Start time')).toHaveAccessibleDescription('Server start error.')
  expect(screen.getByRole('button', { name: 'Save and send invitations', exact: true })).toBeDisabled()
  fireEvent.submit(screen.getByLabelText('Name').closest('form'))
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1)
  browserTimezone = 'America/New_York'
  await userEvent.click(screen.getByRole('button', { name: 'Retry timezone detection' }))
  expect(screen.queryByRole('alert')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Location')).toHaveAccessibleDescription('Server location error.')
  expect(screen.getByLabelText('Start time')).toHaveAccessibleDescription('Server start error.')
  expect(screen.getByLabelText('Name')).toHaveValue('  Practice  ')
  expect(screen.getByLabelText('Description (optional)')).toHaveValue('')
  expect(screen.getByLabelText('Date')).toHaveValue('2030-09-16')
  expect(screen.getByLabelText('Start time')).toHaveValue('15:05')
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1)
  post = () => json({ event: eventResponse }, 201)
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  await screen.findByRole('heading', { name: 'Practice' })
  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')
  expect(posts).toHaveLength(2)
  expect(JSON.parse(posts[1][1].body)).toMatchObject({ timezone: 'America/New_York', date: '2030-09-16', startTime: '15:05', endTime: '16:35' })
})

it.each([
  ['2020-01-01', '15:05', '16:35', 'Start time', /future/],
  ['2030-09-16', '15:05', '15:05', 'End time', /later/],
  ['2030-03-10', '02:30', '03:30', 'Start time', /does not exist/],
  ['2030-03-10', '01:30', '02:30', 'End time', /does not exist/],
])('validates derived-zone schedule %s %s–%s beside visible controls', async (date, startTime, endTime, label, message) => {
  browserTimezone = 'America/New_York'
  mount(); await fill()
  fireEvent.change(screen.getByLabelText('Date'), { target: { value: date } })
  fireEvent.change(screen.getByLabelText('Start time'), { target: { value: startTime } })
  fireEvent.change(screen.getByLabelText('End time'), { target: { value: endTime } })
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  expect(screen.getByLabelText(label)).toHaveAccessibleDescription(message)
  expect(screen.getByLabelText(label)).toHaveFocus()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0)
})

it('retains a committed create intent through attempted Cancel and SPA navigation after response loss', async () => {
  let committed = false, creations = 0
  post = () => {
    if (!committed) { committed = true; creations++; throw new TypeError('Committed response lost') }
    return json({ event: eventResponse }, 201)
  }
  const { router } = mount(); await fill()
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  await screen.findByRole('button', { name: 'Retry same request' })
  for (const action of [() => userEvent.click(screen.getByRole('button', { name: 'Cancel' })),
    () => userEvent.click(screen.getByRole('link', { name: 'Datebook' }))]) {
    await action()
    const dialog = await screen.findByRole('dialog', { name: 'Recover your previous save' })
    expect(dialog).toHaveTextContent('The previous save may have completed.')
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled()
    expect(router.state.location.pathname).toBe('/bands/2/events/new')
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  }
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByRole('heading', { name: 'Practice' })
  expect(creations).toBe(1)
  const writes = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')
  expect(writes).toHaveLength(2)
  expect(writes[1][1].body).toBe(writes[0][1].body)
  expect(writes[1][1].headers.get('Idempotency-Key')).toBe(writes[0][1].headers.get('Idempotency-Key'))
})

it('builds a private partial lineup with eligibility/duplicate filtering, visibility toggle, and caches authoritative invitations', async () => {
  bandOverrides = {
    version: 3,
    instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Drums' }],
    instrumentation: [
      { slotId: 11, instrumentId: 1, label: 'Lead Guitar', position: 0 },
      { slotId: 12, instrumentId: 2, label: 'Drums', position: 1 },
    ],
    members: defaultMembers,
  }
  eventResponse = baseEvent({
    hideFromUninvited: true,
    slots: [
      {
        slotId: 41,
        templateSlotId: 11,
        instrumentId: 1,
        instrumentName: 'Guitar',
        label: 'Lead Guitar',
        position: 0,
        invitation: { invitationId: 91, userId: 18, username: 'sam', firstName: 'Sam', lastName: 'Lee', status: 'pending', respondedAt: null, declineReason: null },
      },
      {
        slotId: 42,
        templateSlotId: 12,
        instrumentId: 2,
        instrumentName: 'Drums',
        label: 'Drums',
        position: 1,
        invitation: null,
      },
      {
        slotId: 43,
        templateSlotId: null,
        instrumentId: 1,
        instrumentName: 'Guitar',
        label: 'Guitar 2',
        position: 2,
        invitation: { invitationId: 92, userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', status: 'pending', respondedAt: null, declineReason: null },
      },
    ],
    myInvitationId: 92,
    canRespond: true,
  })

  const { client } = mount()
  await fill()

  // Template rows initialize with no musicians selected.
  const slot1Musician = screen.getByLabelText('Slot 1 musician')
  const slot2Musician = screen.getByLabelText('Slot 2 musician')
  expect(slot1Musician).toHaveValue('')
  expect(slot2Musician).toHaveValue('')

  // Leader (Alex) is eligible for Guitar (slot 1) but not Drums (slot 2).
  expect(within(slot1Musician).getByRole('option', { name: 'Alex Rivera (@alex)' })).toBeInTheDocument()
  expect(within(slot2Musician).queryByRole('option', { name: 'Alex Rivera (@alex)' })).not.toBeInTheDocument()

  // Selecting Sam in slot 1 removes Sam from slot 2.
  await userEvent.selectOptions(slot1Musician, '18')
  expect(within(slot2Musician).queryByRole('option', { name: 'Sam Lee (@sam)' })).not.toBeInTheDocument()
  expect(within(slot2Musician).getByRole('option', { name: 'Pat Kim (@pat)' })).toBeInTheDocument()

  // Add an event-only slot without writing to the band template.
  await userEvent.click(screen.getByRole('button', { name: 'Add slot' }))
  await userEvent.selectOptions(screen.getByLabelText('Slot 3 instrument'), '1')
  expect(screen.getByLabelText('Slot 3 label')).toHaveValue('Guitar 2')
  await userEvent.selectOptions(screen.getByLabelText('Slot 3 musician'), '17')

  // Toggle visibility on.
  await userEvent.click(screen.getByLabelText('Hide from uninvited band members'))
  expect(screen.getByLabelText('Hide from uninvited band members')).toBeChecked()

  // Unsent edits stay in React memory only: zero writes and nothing published to cache/storage.
  expect(fetchMock.mock.calls.filter(([, options]) => options.method && options.method !== 'GET')).toHaveLength(0)
  expect(client.getQueryData(eventKeys.detail(2, 8))).toBeUndefined()
  expect(window.localStorage.length).toBe(0)
  expect(window.sessionStorage.length).toBe(0)

  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  await screen.findByRole('heading', { name: 'Practice' })

  const posts = fetchMock.mock.calls.filter(([, options]) => options.method === 'POST')
  expect(posts).toHaveLength(1)
  const sent = JSON.parse(posts[0][1].body)
  expect(sent).toEqual({
    templateVersion: 3,
    name: 'Practice',
    type: 'rehearsal',
    date: '2030-09-16',
    startTime: '15:05',
    endTime: '16:35',
    timezone: 'UTC',
    location: 'Studio',
    description: null,
    hideFromUninvited: true,
    slots: [
      { clientKey: expect.stringMatching(uuidPattern), templateSlotId: 11, instrumentId: 1, label: 'Lead Guitar', userId: 18 },
      { clientKey: expect.stringMatching(uuidPattern), templateSlotId: 12, instrumentId: 2, label: 'Drums', userId: null },
      { clientKey: expect.stringMatching(uuidPattern), templateSlotId: null, instrumentId: 1, label: 'Guitar 2', userId: 17 },
    ],
  })
  expect(sent.slots.every((slot) => !Object.hasOwn(slot, 'invitation'))).toBe(true)
  expect(client.getQueryData(eventKeys.detail(2, 8))).toEqual(eventResponse)
})

it('disables Apply default for absent/invalid defaults, maps surviving template slots locally, confirms overwrite, and sends nothing on Apply/Cancel', async () => {
  // Absent default
  bandOverrides = {
    instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Drums' }],
    instrumentation: [
      { slotId: 11, instrumentId: 1, label: 'Guitar', position: 0 },
      { slotId: 12, instrumentId: 2, label: 'Drums', position: 1 },
    ],
    members: defaultMembers,
    defaultLineup: null,
  }
  mount()
  const absentBtn = await screen.findByRole('button', { name: 'Apply default lineup' })
  expect(absentBtn).toBeDisabled()
  expect(absentBtn).toHaveAccessibleDescription(/No default lineup is saved/)
  cleanup()

  // Invalid default
  bandOverrides = {
    ...bandOverrides,
    defaultLineup: { version: 1, isApplicable: false, assignments: [], invalidReasons: [{ code: 'MISSING_SLOT', slotId: 11 }] },
  }
  mount()
  const invalidBtn = await screen.findByRole('button', { name: 'Apply default lineup' })
  expect(invalidBtn).toBeDisabled()
  expect(invalidBtn).toHaveAccessibleDescription(/currently invalid/)
  cleanup()

  // Valid default: remove one template slot, add one custom slot, apply locally, then confirm overwrite, then cancel.
  bandOverrides = {
    ...bandOverrides,
    defaultLineup: {
      version: 2,
      isApplicable: true,
      assignments: [{ slotId: 11, userId: 17 }, { slotId: 12, userId: 19 }],
      invalidReasons: [],
    },
  }
  const { router } = mount()
  await screen.findByRole('heading', { name: 'Create event' })

  // Remove Drums template slot (slot 2) and add custom Guitar slot
  await userEvent.click(screen.getByRole('button', { name: 'Remove Drums' }))
  await userEvent.click(screen.getByRole('button', { name: 'Add slot' }))
  await userEvent.selectOptions(screen.getByLabelText('Slot 2 instrument'), '1')

  await userEvent.click(screen.getByRole('button', { name: 'Apply default lineup' }))
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('17')
  expect(screen.getByLabelText('Slot 2 musician')).toHaveValue('')

  // Change local selection, then verify Apply default confirms before overwriting
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 musician'), '18')
  await userEvent.click(screen.getByRole('button', { name: 'Apply default lineup' }))
  const confirmDialog = await screen.findByRole('dialog', { name: 'Overwrite current musician selections?' })
  await userEvent.click(within(confirmDialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('18')

  await userEvent.click(screen.getByRole('button', { name: 'Apply default lineup' }))
  const confirmDialog2 = await screen.findByRole('dialog', { name: 'Overwrite current musician selections?' })
  await userEvent.click(within(confirmDialog2).getByRole('button', { name: 'Apply default' }))
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('17')
  expect(screen.getByLabelText('Slot 2 musician')).toHaveValue('')

  // Cancel discards local edits without any write requests
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  const unsavedDialog = await screen.findByRole('dialog')
  await userEvent.click(within(unsavedDialog).getByRole('button', { name: 'Discard changes' }))
  expect(router.state.location.pathname).toBe('/bands/2')
  expect(fetchMock.mock.calls.filter(([, options]) => options.method && options.method !== 'GET')).toHaveLength(0)
})

it('enforces the 1–50 slot bounds including empty slots without template writes', async () => {
  // Single slot cannot be removed
  mount()
  await screen.findByRole('heading', { name: 'Create event' })
  expect(screen.getByRole('button', { name: 'Remove Guitar' })).toBeDisabled()
  cleanup()

  // 50 template slots disable Add slot
  bandOverrides = {
    instruments: [{ instrumentId: 1, name: 'Guitar' }],
    instrumentation: Array.from({ length: 50 }, (_, index) => ({
      slotId: index + 1,
      instrumentId: 1,
      label: `Guitar ${index + 1}`,
      position: index,
    })),
    members: [],
  }
  mount()
  await screen.findByRole('heading', { name: 'Create event' })
  expect(screen.getByRole('button', { name: 'Add slot' })).toBeDisabled()
  expect(screen.getByText(/Maximum of 50 slots reached/)).toBeInTheDocument()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method && options.method !== 'GET')).toHaveLength(0)
})

it('preserves outer draft and adopts returned band version after inline custom instrument save without sending invitations', async () => {
  bandOverrides = {
    version: 1,
    instruments: [{ instrumentId: 1, name: 'Guitar' }],
    instrumentation: [
      { slotId: 11, instrumentId: 1, label: 'Guitar', position: 0 },
      { slotId: 12, instrumentId: 1, label: 'Guitar 2', position: 1 },
    ],
    members: defaultMembers,
  }
  const savedBand = baseBand('leader', {
    ...bandOverrides,
    version: 2,
    instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 9, name: 'Synth' }],
  })
  postInstrument = () => json({ instrument: { instrumentId: 9, name: 'Synth' }, band: savedBand }, 201)

  mount()
  await fill()
  await userEvent.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')

  // Save custom instrument inline on slot 2
  await userEvent.click(screen.getByRole('button', { name: 'Add custom instrument for slot 2' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add custom instrument' })
  await userEvent.type(within(dialog).getByLabelText('Custom instrument name'), 'Synth')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))
  await screen.findByText(/Added “Synth” to the band catalog/)

  // Outer draft preserved and no event POST sent yet
  expect(screen.getByLabelText('Name')).toHaveValue('  Practice  ')
  expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('17')
  expect(screen.getByLabelText('Slot 2 instrument')).toHaveValue('9')
  expect(fetchMock.mock.calls.filter(([url, options]) => new URL(url).pathname.endsWith('/events') && options.method === 'POST')).toHaveLength(0)

  // Submitting event uses returned band version (2) and new instrument ID (9)
  await userEvent.click(screen.getByRole('button', { name: 'Save and send invitations', exact: true }))
  await screen.findByRole('heading', { name: 'Practice' })
  const eventPosts = fetchMock.mock.calls.filter(([url, options]) => new URL(url).pathname.endsWith('/events') && options.method === 'POST')
  expect(eventPosts).toHaveLength(1)
  expect(JSON.parse(eventPosts[0][1].body)).toMatchObject({
    templateVersion: 2,
    slots: [
      expect.objectContaining({ templateSlotId: 11, instrumentId: 1, userId: 17 }),
      expect.objectContaining({ templateSlotId: 12, instrumentId: 9, userId: null }),
    ],
  })
})

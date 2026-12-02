// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider, focusManager } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within, fireEvent } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { bandKeys, eventKeys } from '../features/bands/queries.js'
import { resolveLocalDateTime } from '../features/events/schedule.js'

const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera', email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: null, pending_email: null, created_at: 'opaque' }
const band = (role = 'member') => ({ bandId: 2, name: 'The Waves', currentUserRole: role, version: 1, instruments: [{ instrumentId: 1, name: 'Guitar' }], instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }], defaultLineup: null, isActive: true, createdAt: 'opaque', members: [] })
const event = (changes = {}) => {
  const base = { eventId: 8, bandId: 2, name: 'Long rehearsal', type: 'rehearsal', date: '2026-09-19', startTime: '09:05', endTime: '10:35', timezone: 'America/New_York', location: 'A very long rehearsal room location', description: 'Bring charts.', version: 1, hideFromUninvited: false, slots: [{ slotId: 11, templateSlotId: 1, instrumentId: 1, instrumentName: 'Guitar', label: 'Guitar', position: 0, invitation: null }], myInvitationId: null, canManage: true, canRespond: false, createdByUserId: 4, isActive: true, createdAt: 'opaque', updatedAt: 'opaque', ...changes }
  const startsAt = changes.startsAt ?? resolveLocalDateTime(base.date, base.startTime, base.timezone)?.toISOString() ?? '2030-09-16T15:05:00.000Z'
  const endsAt = changes.endsAt ?? resolveLocalDateTime(base.date, base.endTime, base.timezone)?.toISOString() ?? '2030-09-16T16:35:00.000Z'
  return { ...base, startsAt, endsAt }
}
const json = (data) => new Response(JSON.stringify({ data }), { status: 200 })
const failure = (code, status, details) => new Response(JSON.stringify({ error: { code, message: 'Failed', ...(details ? { details } : {}) } }), { status })
const fetchMock = vi.fn()
let clients, role, detail, listedBands, respondHandler

function mount(entry = '/bands/2/events/8') {
  const client = createBandosQueryClient()
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: [entry] })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { router, client }
}

beforeEach(() => {
  clients = []; role = 'member'; detail = event(); listedBands = [band(role)]; respondHandler = null; fetchMock.mockReset()
  fetchMock.mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    const method = (options.method ?? 'GET').toUpperCase()
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return json({ bands: listedBands })
    if (path === '/bands/2') return json({ band: band(role) })
    if (path === '/bands/2/events') return json({ events: detail instanceof Response ? [] : [detail] })
    if (path === '/bands/2/events/8' && method === 'GET') return detail instanceof Response ? detail.clone() : json({ event: detail })
    if (/^\/bands\/2\/events\/8\/invitations\/\d+\/response$/.test(path) && method === 'PUT') {
      if (respondHandler) return respondHandler(path, options)
      throw new Error(`Unhandled response PUT ${path}`)
    }
    throw new Error(`Unexpected request ${method} ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', '') }
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open') }
})
afterEach(() => { cleanup(); clients.forEach((client) => client.clear()); focusManager.setFocused(undefined); vi.unstubAllGlobals() })

it.each(['member', 'leader'])('shows the same complete local event detail for a %s', async (currentRole) => {
  role = currentRole; mount()
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  expect(screen.getByText('Rehearsal')).toBeInTheDocument()
  expect(screen.getByText('19 September 2026')).toHaveAttribute('datetime', '2026-09-19')
  expect(screen.getByText(/9:05/)).toBeInTheDocument()
  expect(screen.getByText(/10:35/)).toBeInTheDocument()
  expect(screen.getByText('America/New_York')).toBeInTheDocument()
  expect(screen.getByText('A very long rehearsal room location')).toBeInTheDocument()
  expect(screen.getByText('Bring charts.')).toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Back' })).toHaveAttribute('href', '/bands/2')
  expect(screen.queryByText('createdAt')).not.toBeInTheDocument()
  if (currentRole === 'member') expect(screen.queryByRole('button', { name: 'Event settings' })).not.toBeInTheDocument()
  else expect(screen.getByRole('button', { name: 'Event settings' })).toBeInTheDocument()
})

it('omits an empty description and does not request malformed event IDs', async () => {
  detail = event({ description: null }); mount()
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  expect(screen.queryByRole('heading', { name: 'Description' })).not.toBeInTheDocument()
  cleanup(); mount('/bands/2/events/01')
  await screen.findByRole('heading', { name: 'This event is no longer available.' })
  expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/events/01'))).toHaveLength(0)
})

it('uses neutral unavailable recovery and retains cached detail through a failed refresh', async () => {
  mount(); await screen.findByRole('heading', { name: 'Long rehearsal' })
  detail = failure('EVENT_NOT_FOUND', 404)
  await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
  await screen.findByRole('heading', { name: 'This event is no longer available.' })
  cleanup(); detail = event({ bandId: 3 }); mount()
  await screen.findByRole("heading", { name: "This event is no longer available." })
  cleanup(); detail = event(); const { client } = mount()
  await screen.findByRole("heading", { name: "Long rehearsal" })
  detail = failure("INTERNAL_ERROR", 503)
  await act(() => client.invalidateQueries({ queryKey: ["private", "band", 2, "event", 8] }))
  await screen.findByText('We couldn’t update this event.')
  expect(screen.getByRole('heading', { name: 'Long rehearsal' })).toBeInTheDocument()
  detail = event({ name: 'Updated rehearsal' })
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByRole('heading', { name: 'Updated rehearsal' })
})

it('removes a stale event workspace when its detail read denies band access', async () => {
  role = 'leader'
  listedBands = [band(role)]
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  client.setQueryData(eventKeys.list(2), [event()])
  client.setQueryData(bandKeys.detail(3), { bandId: 3, name: 'Another band' })
  listedBands = []
  detail = failure('BAND_NOT_FOUND', 404)

  await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
  expect(await screen.findByRole('heading', { name: 'This band is no longer available' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Long rehearsal' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Delete event' })).not.toBeInTheDocument()
  expect(client.getQueryData(eventKeys.detail(2, 8))).toBeUndefined()
  expect(client.getQueryData(eventKeys.list(2))).toBeUndefined()
  expect(client.getQueryData(bandKeys.detail(2))).toBeNull()
  expect(client.getQueryData(bandKeys.detail(3))).toEqual({ bandId: 3, name: 'Another band' })
  await userEvent.click(screen.getByRole('link', { name: 'Go home' }))
  expect(await screen.findByRole('heading', { name: 'Personal datebook' })).toBeInTheDocument()
})

it('redirects an expired event read through the existing protected-session boundary', async () => {
  detail = failure('AUTHENTICATION_REQUIRED', 401)
  const { router } = mount('/bands/2/events/8?from=mail#detail')
  await screen.findByRole('heading', { name: 'Login' })
  await waitFor(() => expect(router.state.location.state.destination).toBe('/bands/2/events/8?from=mail#detail'))
})

it.each(['/bands/2/events/8', '/bands/2/events/8?from=datebook'])('keeps band tabs above title, Back, and facts for %s', async (entry) => {
  const { router } = mount(entry)
  const title = await screen.findByRole('heading', { name: 'Long rehearsal' })
  const tabs = screen.getByRole('navigation', { name: 'Band workspace' })
  expect(within(tabs).getByRole('link', { name: 'Schedule' })).toHaveAttribute('href', '/bands/2')
  expect(within(tabs).getByRole('link', { name: 'Members' })).toHaveAttribute('href', '/bands/2/members')
  expect(within(tabs).queryByRole('link', { name: 'Settings' })).not.toBeInTheDocument()
  const back = screen.getByRole('link', { name: 'Back' })
  expect(tabs.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(title.compareDocumentPosition(back) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  expect(back.compareDocumentPosition(screen.getByText('19 September 2026')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  await userEvent.click(back)
  expect(router.state.location.pathname).toBe('/bands/2')
})

it('opens the leader menu by keyboard, dismisses it, and hands confirmation focus back to the cog', async () => {
  role = 'leader'; detail = event({ date: '2099-10-01' }); mount()
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  expect(within(screen.getByRole('navigation', { name: 'Band workspace' })).getByRole('link', { name: 'Settings' })).toBeInTheDocument()
  const cog = screen.getByRole('button', { name: 'Event settings' })
  expect(screen.queryByRole('link', { name: 'Edit Event' })).not.toBeInTheDocument()
  cog.focus()
  await userEvent.keyboard('{ArrowDown}')
  expect(screen.getByRole('link', { name: 'Edit Event' })).toHaveFocus()
  expect(screen.getByRole('link', { name: 'Edit Event' })).toHaveAttribute('href', '/bands/2/events/8/edit')
  await userEvent.tab()
  expect(screen.getByRole('button', { name: 'Delete Event' })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(cog).toHaveFocus()
  expect(cog).toHaveAttribute('aria-expanded', 'false')
  await userEvent.keyboard('{Enter}')
  fireEvent.pointerDown(document.body)
  expect(cog).toHaveFocus()
  expect(cog).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(cog)
  await userEvent.click(screen.getByRole('button', { name: 'Delete Event' }))
  const dialog = await screen.findByRole('dialog')
  expect(cog).toHaveAttribute('aria-expanded', 'false')
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  expect(fetchMock.mock.calls.some(([, options]) => options?.method === 'DELETE')).toBe(false)
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(cog).toHaveFocus()
  await userEvent.click(cog)
  await userEvent.click(screen.getByRole('link', { name: 'Edit Event' }))
  await screen.findByRole('heading', { name: 'Edit event' })
})

it('removes Edit at the live start cutoff while keeping Delete reachable in the open menu', async () => {
  role = 'leader'; detail = event({ date: '2099-10-01' })
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-10-01T09:59:59Z'))
  try {
    act(() => client.setQueryData(eventKeys.detail(2, 8), event({ date: '2026-10-01', startTime: '10:00', endTime: '11:00', timezone: 'UTC' })))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    fireEvent.click(screen.getByRole('button', { name: 'Event settings' }))
    expect(screen.getByRole('link', { name: 'Edit Event' })).toHaveFocus()
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(screen.queryByRole('link', { name: 'Edit Event' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete Event' })).toHaveFocus()
  } finally { vi.useRealTimers() }
})

it('returns to band Schedule after entering detail from Datebook', async () => {
  detail = event({ date: '2099-10-01', slots: lineupSlots({ ownStatus: 'pending' }), myInvitationId: 501, canRespond: true })
  const { router } = mount('/')
  const datebookLink = await screen.findByRole('link', { name: /Long rehearsal/ })
  expect(datebookLink).toHaveTextContent('Pending')
  await userEvent.click(datebookLink)
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  await userEvent.click(screen.getByRole('link', { name: 'Back' }))
  expect(router.state.location.pathname).toBe('/bands/2')
})

it('removes a declined invitation from Datebook and restores it after accepting again', async () => {
  detail = event({ date: '2099-10-01', slots: lineupSlots({ ownStatus: 'pending' }), myInvitationId: 501, canRespond: true })
  respondHandler = (_path, options) => {
    const body = JSON.parse(options.body)
    detail = event({
      date: '2099-10-01',
      version: detail.version + 1,
      slots: lineupSlots({ ownStatus: body.status, ownReason: body.declineReason ?? null }),
      myInvitationId: 501,
      canRespond: true,
    })
    return json({ event: detail })
  }
  const { router } = mount('/')
  const initialLink = await screen.findByRole('link', { name: /Long rehearsal/ })
  expect(initialLink).toHaveTextContent('Pending')
  await userEvent.click(initialLink)
  await screen.findByRole('heading', { name: 'Long rehearsal' })

  await userEvent.click(screen.getByRole('radio', { name: 'Decline' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  await screen.findByText('Response saved as Declined.')

  await act(() => router.navigate('/'))
  expect(await screen.findByText('No upcoming invitations.')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Long rehearsal/ })).not.toBeInTheDocument()

  // Still reachable from band schedule for re-acceptance
  await userEvent.click(screen.getByRole('link', { name: 'The Waves schedule' }))
  await userEvent.click(await screen.findByRole('link', { name: /Long rehearsal/ }))
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  await userEvent.click(screen.getByRole('radio', { name: 'Accept' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  await screen.findByText('Response saved as Accepted.')

  await act(() => router.navigate('/'))
  const restoredLink = await screen.findByRole('link', { name: /Long rehearsal/ })
  expect(restoredLink).toHaveTextContent('Accepted')
})

function lineupSlots({ includeLeaderReasons = false, ownStatus = 'declined', ownReason = 'Out of town', includeOwn = true } = {}) {
  return [
    {
      slotId: 11, templateSlotId: 1, instrumentId: 1, instrumentName: 'Guitar', label: 'Lead Guitar', position: 0,
      invitation: includeOwn ? {
        invitationId: 501, userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera',
        status: ownStatus, respondedAt: ownStatus === 'pending' ? null : '2026-09-10T12:00:00.000Z',
        declineReason: ownStatus === 'declined' ? ownReason : null,
      } : null,
    },
    {
      slotId: 12, templateSlotId: 2, instrumentId: 2, instrumentName: 'Bass', label: 'Bass', position: 1,
      invitation: {
        invitationId: 502, userId: 22, username: 'sam', firstName: 'Sam', lastName: 'Lee',
        status: 'declined', respondedAt: '2026-09-10T13:00:00.000Z',
        ...(includeLeaderReasons ? { declineReason: 'Family commitment' } : {}),
      },
    },
    {
      slotId: 13, templateSlotId: 3, instrumentId: 3, instrumentName: 'Drums', label: 'Drums', position: 2,
      invitation: {
        invitationId: 503, userId: 25, username: 'maya', firstName: 'Maya', lastName: 'Patel',
        status: 'accepted', respondedAt: '2026-09-10T14:00:00.000Z',
        ...(includeLeaderReasons ? { declineReason: null } : {}),
      },
    },
    {
      slotId: 14, templateSlotId: 4, instrumentId: 4, instrumentName: 'Vocals', label: 'Lead Vocals', position: 3,
      invitation: {
        invitationId: 504, userId: 28, username: 'chris', firstName: 'Chris', lastName: 'Ng',
        status: 'pending', respondedAt: null,
        ...(includeLeaderReasons ? { declineReason: null } : {}),
      },
    },
    {
      slotId: 15, templateSlotId: 5, instrumentId: 5, instrumentName: 'Keyboards', label: 'Keyboards', position: 4,
      invitation: null,
    },
  ]
}

it('shows full issued lineup, empty slots, statuses, and private decline reasons only to leader or owner', async () => {
  // Unassigned leader sees all returned decline reasons and management controls, but no own response controls
  role = 'leader'
  detail = event({
    date: '2099-10-01',
    canManage: true,
    canRespond: false,
    myInvitationId: null,
    slots: lineupSlots({ includeLeaderReasons: true, includeOwn: false }),
  })
  mount()
  await screen.findByRole('heading', { name: 'Lineup' })
  expect(screen.getByText('Lead Guitar')).toBeInTheDocument()
  expect(screen.getAllByText('Empty slot')).toHaveLength(2)
  expect(screen.getByText(/Sam Lee \(@sam\)/)).toBeInTheDocument()
  expect(screen.getByText('Declined')).toBeInTheDocument()
  expect(screen.getByText('Family commitment')).toBeInTheDocument()
  expect(screen.getByText('Accepted')).toBeInTheDocument()
  expect(screen.getByText('Pending')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Event settings' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Your invitation' })).not.toBeInTheDocument()

  // Assigned member sees own decline reason and response controls, never another viewer's private reason
  cleanup()
  role = 'member'
  detail = event({
    date: '2099-10-01',
    canManage: false,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ includeLeaderReasons: false, ownStatus: 'declined', ownReason: 'Out of town' }),
  })
  mount()
  await screen.findByRole('heading', { name: 'Your invitation' })
  const memberLineup = screen.getByRole('heading', { name: 'Lineup' }).closest('section')
  expect(within(memberLineup).getByText('Out of town')).toBeInTheDocument()
  expect(within(memberLineup).queryByText('Family commitment')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Event settings' })).not.toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Decline' })).toBeChecked()
  expect(screen.getByLabelText('Decline reason (optional)')).toHaveValue('Out of town')

  // Uninvited member sees full lineup/statuses, no private reasons, no response or management controls
  cleanup()
  role = 'member'
  detail = event({
    date: '2099-10-01',
    canManage: false,
    canRespond: false,
    myInvitationId: null,
    slots: lineupSlots({ includeLeaderReasons: false, includeOwn: false }),
  })
  mount()
  await screen.findByRole('heading', { name: 'Lineup' })
  expect(screen.getByText(/Sam Lee \(@sam\)/)).toBeInTheDocument()
  expect(screen.getByText('Declined')).toBeInTheDocument()
  expect(screen.queryByText('Family commitment')).not.toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Your invitation' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Event settings' })).not.toBeInTheDocument()
})

it('validates pending selection and 1,000-char decline reason without truncating, saves with keyed intent, updates caches, and clears reason on Accept', async () => {
  role = 'leader'
  detail = event({
    date: '2099-10-01',
    version: 3,
    canManage: true,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ includeLeaderReasons: true, ownStatus: 'pending', ownReason: null }),
  })
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Your invitation' })
  client.setQueryData(eventKeys.list(2), [detail])

  // Leader who is assigned gets both management controls and own response controls
  expect(screen.getByRole('button', { name: 'Event settings' })).toBeInTheDocument()
  expect(screen.getByRole('radio', { name: 'Accept' })).not.toBeChecked()
  expect(screen.getByRole('radio', { name: 'Decline' })).not.toBeChecked()

  // Pending cannot be submitted
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText('Choose Accept or Decline before saving your response.')).toBeInTheDocument()
  expect(fetchMock.mock.calls.filter(([, opts]) => opts?.method === 'PUT')).toHaveLength(0)

  // Oversized decline reason (>1000 chars) is preserved with error and never truncated
  await userEvent.click(screen.getByRole('radio', { name: 'Decline' }))
  const oversized = 'x'.repeat(1001)
  const textarea = screen.getByLabelText('Decline reason (optional)')
  fireEvent.change(textarea, { target: { value: oversized } })
  expect(textarea).toHaveValue(oversized)
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText('Decline reason must be 1,000 characters or fewer.')).toBeInTheDocument()
  expect(textarea).toHaveValue(oversized)
  expect(fetchMock.mock.calls.filter(([, opts]) => opts?.method === 'PUT')).toHaveLength(0)

  // Valid decline submission sends immutable invitationId, expectedVersion, Idempotency-Key, and updates detail + list caches
  const requests = []
  respondHandler = async (path, options) => {
    const body = JSON.parse(options.body)
    requests.push({ path, key: new Headers(options.headers).get('Idempotency-Key'), body })
    detail = event({
      date: '2099-10-01',
      version: detail.version + 1,
      canManage: true,
      canRespond: true,
      myInvitationId: 501,
      slots: lineupSlots({
        includeLeaderReasons: true,
        ownStatus: body.status,
        ownReason: body.status === 'declined' ? (body.declineReason ?? null) : null,
      }),
    })
    return json({ event: detail })
  }

  fireEvent.change(textarea, { target: { value: '  Conflict with tour  ' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText('Response saved as Declined.')).toBeInTheDocument()
  expect(requests).toHaveLength(1)
  expect(requests[0].path).toBe('/bands/2/events/8/invitations/501/response')
  expect(requests[0].key).toMatch(/^[0-9a-f-]{36}$/i)
  expect(requests[0].body).toEqual({ expectedVersion: 3, status: 'declined', declineReason: 'Conflict with tour' })
  expect(client.getQueryData(eventKeys.detail(2, 8)).version).toBe(4)
  expect(client.getQueryData(eventKeys.list(2))[0].slots[0].invitation.status).toBe('declined')

  // Declined user can change back to Accepted; Accept omits/nulls declineReason so backend clears it
  await userEvent.click(screen.getByRole('radio', { name: 'Accept' }))
  expect(screen.queryByLabelText('Decline reason (optional)')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText('Response saved as Accepted.')).toBeInTheDocument()
  expect(requests).toHaveLength(2)
  expect(requests[1].key).not.toBe(requests[0].key)
  expect(requests[1].body).toEqual({ expectedVersion: 4, status: 'accepted' })
  expect(client.getQueryData(eventKeys.detail(2, 8)).slots[0].invitation.declineReason).toBeNull()
  expect(client.getQueryData(eventKeys.list(2))[0].slots[0].invitation.status).toBe('accepted')

  // No-op status save does not claim another notification
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText(/no new notification was queued/i)).toBeInTheDocument()
})

it('handles stale version with explicit reload and uncertain retry with identical key, path, and body', async () => {
  role = 'member'
  detail = event({
    date: '2099-10-01',
    version: 2,
    canManage: false,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ ownStatus: 'pending', ownReason: null }),
  })
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Your invitation' })
  client.setQueryData(eventKeys.list(2), [detail])

  // Stale response preserves draft until explicit reload
  respondHandler = async () => failure('STALE_VERSION', 409)
  await userEvent.click(screen.getByRole('radio', { name: 'Decline' }))
  fireEvent.change(screen.getByLabelText('Decline reason (optional)'), { target: { value: 'Sick day' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText(/This record changed since you loaded it/)).toBeInTheDocument()
  expect(screen.getByLabelText('Decline reason (optional)')).toHaveValue('Sick day')
  expect(client.getQueryData(eventKeys.detail(2, 8)).slots[0].invitation.status).toBe('pending')

  // Reload latest replaces draft with authoritative server state
  detail = event({
    date: '2099-10-01',
    version: 5,
    canManage: false,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ ownStatus: 'accepted', ownReason: null }),
  })
  await userEvent.click(screen.getByRole('button', { name: 'Reload latest' }))
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes and reload' }))
  await waitFor(() => expect(screen.getByRole('radio', { name: 'Accept' })).toBeChecked())

  // Uncertain network/500 failure freezes intent and replays identical key, path, and body
  const attempts = []
  respondHandler = async (path, options) => {
    attempts.push({ path, key: new Headers(options.headers).get('Idempotency-Key'), body: options.body })
    if (attempts.length === 1) return failure('INTERNAL_ERROR', 503)
    detail = event({
      date: '2099-10-01',
      version: 6,
      canManage: false,
      canRespond: true,
      myInvitationId: 501,
      slots: lineupSlots({ ownStatus: 'declined', ownReason: 'Delayed flight' }),
    })
    return json({ event: detail })
  }
  await userEvent.click(screen.getByRole('radio', { name: 'Decline' }))
  fireEvent.change(screen.getByLabelText('Decline reason (optional)'), { target: { value: 'Delayed flight' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByRole('button', { name: 'Retry same request' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save response' })).toBeDisabled()
  expect(client.getQueryData(eventKeys.list(2))[0].slots[0].invitation.status).toBe('accepted')

  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  expect(await screen.findByText('Response saved as Declined.')).toBeInTheDocument()
  expect(attempts).toHaveLength(2)
  expect(attempts[1]).toEqual(attempts[0])
  expect(client.getQueryData(eventKeys.list(2))[0].slots[0].invitation.status).toBe('declined')
})

it('closes editing and responses at exact start without renewing session, and respects server EVENT_STARTED', async () => {
  role = 'leader'
  detail = event({
    date: '2099-10-01',
    canManage: true,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ includeLeaderReasons: true, ownStatus: 'accepted', ownReason: null }),
  })
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Your invitation' })
  const callsBeforeTimer = fetchMock.mock.calls.length

  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(new Date('2026-10-01T09:59:59Z'))
  try {
    act(() => client.setQueryData(eventKeys.detail(2, 8), event({
      date: '2026-10-01', startTime: '10:00', endTime: '11:00', timezone: 'UTC',
      canManage: true, canRespond: true, myInvitationId: 501,
      slots: lineupSlots({ includeLeaderReasons: true, ownStatus: 'accepted', ownReason: null }),
    })))
    await act(async () => { await vi.advanceTimersByTimeAsync(0) })
    expect(screen.getByRole('button', { name: 'Save response' })).toBeInTheDocument()

    // Exact start makes response and edit read-only without any network/session-renewing request
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect(screen.queryByRole('button', { name: 'Save response' })).not.toBeInTheDocument()
    expect(screen.getByText(/This event has started and responses are closed/)).toBeInTheDocument()
    expect(screen.getByText(/Sam Lee \(@sam\)/)).toBeInTheDocument()
    expect(fetchMock.mock.calls.length).toBe(callsBeforeTimer)
    fireEvent.click(screen.getByRole('button', { name: 'Event settings' }))
    expect(screen.queryByRole('link', { name: 'Edit Event' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete Event' })).toBeInTheDocument()
  } finally {
    vi.useRealTimers()
  }

  // Server EVENT_STARTED overrides browser clock assumptions
  cleanup()
  role = 'leader'
  detail = event({
    date: '2099-10-01',
    canManage: true,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ includeLeaderReasons: true, ownStatus: 'pending', ownReason: null }),
  })
  respondHandler = async () => {
    detail = event({
      date: '2099-10-01',
      canManage: true,
      canRespond: false,
      myInvitationId: 501,
      slots: lineupSlots({ includeLeaderReasons: true, ownStatus: 'pending', ownReason: null }),
    })
    return failure('EVENT_STARTED', 409)
  }
  mount()
  await screen.findByRole('heading', { name: 'Your invitation' })
  await userEvent.click(screen.getByRole('radio', { name: 'Accept' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByText('This event has already started. Responses are closed.')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Save response' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Event settings' }))
  expect(screen.queryByRole('link', { name: 'Edit Event' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete Event' })).toBeInTheDocument()
})

it('recovers from retired/hidden invitation and removes leader controls on role change', async () => {
  // Retired invitation on a now-hidden event uses unavailable recovery and evicts caches
  role = 'member'
  detail = event({
    date: '2099-10-01',
    canManage: false,
    canRespond: true,
    myInvitationId: 501,
    slots: lineupSlots({ ownStatus: 'pending', ownReason: null }),
  })
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Your invitation' })
  client.setQueryData(eventKeys.list(2), [detail])

  respondHandler = async () => {
    detail = failure('EVENT_NOT_FOUND', 404)
    return failure('INVITATION_NOT_FOUND', 404)
  }
  await userEvent.click(screen.getByRole('radio', { name: 'Accept' }))
  await userEvent.click(screen.getByRole('button', { name: 'Save response' }))
  expect(await screen.findByRole('heading', { name: 'This event is no longer available.' })).toBeInTheDocument()
  expect(client.getQueryData(eventKeys.detail(2, 8))).toBeNull()
  expect(client.getQueryData(eventKeys.list(2))).toEqual([])

  // Changed role removes leader management controls and private reasons for other users
  cleanup()
  role = 'leader'
  detail = event({
    date: '2099-10-01',
    canManage: true,
    canRespond: false,
    myInvitationId: null,
    slots: lineupSlots({ includeLeaderReasons: true, includeOwn: false }),
  })
  mount()
  await screen.findByRole('button', { name: 'Event settings' })
  expect(screen.getByText('Family commitment')).toBeInTheDocument()

  detail = event({
    date: '2099-10-01',
    canManage: false,
    canRespond: false,
    myInvitationId: null,
    slots: lineupSlots({ includeLeaderReasons: false, includeOwn: false }),
  })
  await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Event settings' })).not.toBeInTheDocument())
  expect(screen.queryByText('Family commitment')).not.toBeInTheDocument()
})

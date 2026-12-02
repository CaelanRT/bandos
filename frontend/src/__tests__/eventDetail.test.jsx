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
const failure = (code, status) => new Response(JSON.stringify({ error: { code, message: 'Failed' } }), { status })
const fetchMock = vi.fn()
let clients, role, detail, listedBands

function mount(entry = '/bands/2/events/8') {
  const client = createBandosQueryClient()
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: [entry] })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { router, client }
}

beforeEach(() => {
  clients = []; role = 'member'; detail = event(); listedBands = [band(role)]; fetchMock.mockReset()
  fetchMock.mockImplementation(async (url) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return json({ bands: listedBands })
    if (path === '/bands/2') return json({ band: band(role) })
    if (path === '/bands/2/events') return json({ events: detail instanceof Response ? [] : [detail] })
    if (path === '/bands/2/events/8') return detail instanceof Response ? detail.clone() : json({ event: detail })
    throw new Error(`Unexpected request ${path}`)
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
  detail = event({ date: '2099-10-01' })
  const { router } = mount('/')
  await userEvent.click(await screen.findByRole('link', { name: /Long rehearsal/ }))
  await screen.findByRole('heading', { name: 'Long rehearsal' })
  await userEvent.click(screen.getByRole('link', { name: 'Back' }))
  expect(router.state.location.pathname).toBe('/bands/2')
})

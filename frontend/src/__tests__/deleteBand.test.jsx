// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { bandKeys, eventKeys, pollKeys } from '../features/bands/queries.js'

const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera',
  email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: null, pending_email: null, created_at: 'opaque' }
const member = { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1] }
const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status = 400, details, headers) => new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status, headers })
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done }); return { promise, resolve } }
const fetchMock = vi.fn()
let band, other, remove, clients, detailRead, listRead, signedIn
const dialogDescriptors = Object.fromEntries(['showModal', 'close'].map((name) =>
  [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)]))
function mount(entries = ['/bands/2/settings']) {
  const client = createBandosQueryClient()
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } })
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: entries, initialIndex: entries.length - 1 })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { client, router }
}
const writes = () => fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')
async function enter(value = 'Zebra') { fireEvent.change(await screen.findByLabelText('Band name'), { target: { value } }) }
async function openDelete() {
  await userEvent.click(await screen.findByRole('button', { name: 'Delete band' }))
  return screen.getByRole('dialog', { name: 'Delete Alpha?' })
}
async function confirm() {
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete Alpha?' })).getByRole('button', { name: 'Delete band' }))
}
beforeEach(() => {
  clients = []; signedIn = true
  band = { bandId: 2, name: 'Alpha', currentUserRole: 'leader', version: 1, instruments: [{ instrumentId: 1, name: 'Guitar' }], instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }], defaultLineup: null, isActive: true, createdAt: 'opaque', members: [member] }
  other = { ...band, bandId: 3, name: 'Middle', currentUserRole: 'member' }
  detailRead = () => json({ band }); listRead = () => json({ bands: [band, other] })
  remove = () => { detailRead = () => failure('BAND_NOT_FOUND', 404); listRead = () => json({ bands: [other] }); return json({ message: 'Band deleted' }) }
  fetchMock.mockReset().mockImplementation(async (url, options) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return signedIn ? json({ user, session: sessionFixture }) : failure('AUTHENTICATION_REQUIRED', 401)
    if (path === '/bands') return listRead()
    if (path === '/bands/2') return options.method === 'DELETE' ? remove() : detailRead()
    if (path === '/bands/3') return json({ band: other })
    if (path === '/auth/login') { signedIn = true; return json({ user, session: sessionFixture, message: 'OK' }) }
    if (path === '/auth/logout') { signedIn = false; return json({ user, session: sessionFixture, message: 'OK' }) }
    throw new Error(`Unexpected request ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function () { this.setAttribute('open', '') } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function () { this.removeAttribute('open') } })
})
afterEach(() => {
  cleanup(); clients.forEach((client) => client.clear()); vi.restoreAllMocks(); vi.unstubAllGlobals()
  for (const [name, descriptor] of Object.entries(dialogDescriptors)) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else delete HTMLDialogElement.prototype[name]
  }
})

it('focuses Cancel and restores the trigger after Cancel or Escape without deleting the draft or band', async () => {
  mount(); await enter('Draft')
  let dialog = await openDelete()
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  expect(within(dialog).getByText(/Upcoming events and open rehearsal polls will be cancelled, with cancellation emails sent according to normal recipient rules and each musician’s notification preferences\./)).toBeInTheDocument()
  expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.getByRole('button', { name: 'Delete band' })).toHaveFocus()
  dialog = await openDelete(); fireEvent(dialog, new Event('cancel', { cancelable: true }))
  expect(screen.getByRole('button', { name: 'Delete band' })).toHaveFocus()
  expect(screen.getByLabelText('Band name')).toHaveValue('Draft')
  expect(writes()).toHaveLength(0)
})

it('holds pending navigation, sends one versioned delete and discards a dirty rename without a second prompt', async () => {
  const pending = deferred(); remove = () => pending.promise
  const { client, router } = mount(['/bands/2/members', '/bands/2/settings'])
  await enter('Draft'); await openDelete(); await confirm()
  const dialog = screen.getByRole('dialog', { name: 'Delete Alpha?' })
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toBeDisabled()
  fireEvent(dialog, new Event('cancel', { cancelable: true }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Delete band' }))
  expect(writes()).toHaveLength(1)
  expect(JSON.parse(writes()[0][1].body)).toEqual({ expectedVersion: 1 })
  expect(writes()[0][1].headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
  await act(() => router.navigate(-1))
  expect(await screen.findByRole('button', { name: 'Discard changes' })).toBeDisabled()
  client.setQueryData(eventKeys.list(2), ['private'])
  client.setQueryData(eventKeys.detail(2, 8), { eventId: 8 })
  client.setQueryData(pollKeys.list(2), ['private poll'])
  client.setQueryData(pollKeys.detail(2, 9), { pollId: 9 })
  detailRead = () => failure('BAND_NOT_FOUND', 404); listRead = () => json({ bands: [other] })
  await act(async () => pending.resolve(json({ message: 'Band deleted' })))
  await screen.findByText('Band deleted.')
  expect(router.state.location.pathname).toBe('/')
  expect(router.state.historyAction).toBe('REPLACE')
  expect(router.state.location.state?.bandDeleted).toBeUndefined()
  expect(client.getQueryData(bandKeys.detail(2))).toBeNull()
  expect(client.getQueryData(eventKeys.list(2))).toBeUndefined()
  expect(client.getQueryData(eventKeys.detail(2, 8))).toBeUndefined()
  expect(client.getQueryData(pollKeys.list(2))).toBeUndefined()
  expect(client.getQueryData(pollKeys.detail(2, 9))).toBeUndefined()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await act(() => router.navigate(-1))
  await screen.findByText('This band is no longer available')
  await userEvent.click(screen.getByRole('link', { name: 'Go home' }))
  expect(screen.queryByText('Band deleted.')).not.toBeInTheDocument()
  await act(() => router.navigate('/bands/2/settings'))
  await screen.findByText('This band is no longer available')
  expect(screen.queryByRole('button', { name: 'Delete band' })).not.toBeInTheDocument()
})

it('cancels late detail, list, and associated resource reads without affecting other bands', async () => {
  const { client } = mount(); await screen.findByLabelText('Band name')
  const detail = deferred(), list = deferred(), events = deferred()
  detailRead = () => detail.promise; listRead = () => list.promise
  client.setQueryData([...bandKeys.detail(3), 'events'], ['keep'])
  let reads
  act(() => { reads = Promise.allSettled([
    client.invalidateQueries({ queryKey: bandKeys.detail(2) }),
    client.invalidateQueries({ queryKey: bandKeys.list }),
    client.fetchQuery({ queryKey: [...bandKeys.detail(2), 'events'], queryFn: () => events.promise }),
  ]) })
  await openDelete(); await confirm(); await screen.findByText('Band deleted.')
  await act(async () => { detail.resolve(json({ band })); list.resolve(json({ bands: [band, other] })); events.resolve(['stale']); await reads })
  expect(client.getQueryData(bandKeys.detail(2))).toBeNull()
  expect(client.getQueryData(bandKeys.list).map((item) => item.bandId)).toEqual([3])
  expect(client.getQueryData([...bandKeys.detail(2), 'events'])).toBeUndefined()
  expect(client.getQueryData([...bandKeys.detail(3), 'events'])).toEqual(['keep'])
})

it.each(['network', 'server', 'malformed'])('retries an uncertain %s deletion with the original key and version', async (mode) => {
  remove = () => { if (mode === 'network') throw new TypeError('Offline'); return mode === 'server' ? failure('INTERNAL_ERROR', 500) : json({}) }
  mount(); await enter('Draft'); await openDelete(); await confirm()
  await screen.findByRole('button', { name: 'Retry same request' })
  expect(screen.queryByText('Band deleted.')).not.toBeInTheDocument()
  expect(screen.getByRole('dialog')).toBeInTheDocument()
  expect(screen.getByLabelText('Band name')).toHaveValue('Draft')
  expect(writes()).toHaveLength(1)
  if (mode === 'network') {
    await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(screen.getByRole('link', { name: 'Middle' }))
    await screen.findByRole('dialog', { name: 'Recover your previous save' })
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    await openDelete()
  }
  remove = () => json({ message: 'Band deleted' })
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByText('Band deleted.')
  expect(writes()).toHaveLength(2)
  expect(writes()[1][1].body).toBe(writes()[0][1].body)
  expect(writes()[1][1].headers.get('Idempotency-Key')).toBe(writes()[0][1].headers.get('Idempotency-Key'))
})

it.each(['direct', 'uncertain'])('recovers %s unavailability without claiming this request deleted the band', async (mode) => {
  remove = () => {
    detailRead = () => failure('BAND_NOT_FOUND', 404); listRead = () => json({ bands: [other] })
    return failure(mode === 'direct' ? 'BAND_NOT_FOUND' : 'INTERNAL_ERROR', mode === 'direct' ? 404 : 500)
  }
  const { client } = mount(); await enter('Draft')
  client.setQueryData([...bandKeys.detail(2), 'events'], ['private'])
  await openDelete(); await confirm()
  if (mode === 'uncertain') {
    await screen.findByRole('button', { name: 'Retry same request' })
    remove = () => failure('BAND_NOT_FOUND', 404)
    await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  }
  await screen.findByText('This band is no longer available')
  expect(client.getQueryData([...bandKeys.detail(2), 'events'])).toBeUndefined()
  await userEvent.click(screen.getByRole('link', { name: 'Go home' }))
  expect(screen.queryByText('Band deleted.')).not.toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('gates member Settings and suppresses delete while role is loading', async () => {
  const pending = deferred(); detailRead = () => pending.promise
  mount(); await screen.findByText('Loading band…')
  expect(screen.queryByRole('button', { name: 'Delete band' })).not.toBeInTheDocument()
  await act(async () => pending.resolve(json({ band: { ...band, currentUserRole: 'member' } })))
  await screen.findByText('Only band leaders can access Settings.')
  expect(screen.queryByRole('button', { name: 'Delete band' })).not.toBeInTheDocument()
})

it.each(['member', 'failed'])('handles denied deletion with a %s permission check', async (mode) => {
  remove = () => {
    detailRead = () => mode === 'failed' ? failure('INTERNAL_ERROR', 503) : json({ band: { ...band, currentUserRole: 'member' } })
    return failure('LEADER_REQUIRED', 403)
  }
  mount(); await enter('Draft'); await openDelete(); await confirm()
  if (mode === 'member') await screen.findByText('Only band leaders can access Settings.')
  else {
    await waitFor(() => expect(screen.getByRole('button', { name: 'Retry permissions' })).toBeEnabled())
    expect(screen.queryByRole('button', { name: 'Delete band' })).not.toBeInTheDocument()
    detailRead = () => json({ band })
    await userEvent.click(screen.getByRole('button', { name: 'Retry permissions' }))
    await screen.findByRole('button', { name: 'Delete band' })
  }
  expect(writes()).toHaveLength(1)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('expires the session without preserving the draft or private data', async () => {
  remove = () => failure('AUTHENTICATION_REQUIRED', 401)
  const { client } = mount(); await enter('Draft'); await openDelete(); await confirm()
  await screen.findByRole('heading', { name: 'Login' })
  expect(client.getQueryCache().findAll({ queryKey: ['private'] })).toHaveLength(0)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(writes()).toHaveLength(1)
})

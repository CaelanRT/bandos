// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider, focusManager } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { bandKeys } from '../features/bands/queries.js'

const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera',
  email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: null, pending_email: null, created_at: 'opaque' }
const band = (bandId, name, currentUserRole = 'member') => ({ bandId, name, currentUserRole, version: 1, instruments: [{ instrumentId: 1, name: 'Guitar' }], instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }], defaultLineup: null,
  isActive: true, createdAt: 'opaque', members: [] })
const json = (data) => new Response(JSON.stringify({ data }), { status: 200 })
const failure = (code, status) => new Response(JSON.stringify({ error: { code, message: 'Failed' } }), { status })
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done }); return { promise, resolve } }
const fetchMock = vi.fn()
let list, details, clients
function mount(entry = '/') {
  const client = createBandosQueryClient()
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } })
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: [entry] })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { client, router }
}
function count(path) { return fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === `/api/v1${path}`).length }
async function tabReturn() { await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) }) }
beforeEach(() => {
  clients = []; list = []; details = {}
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (url) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return json({ bands: list })
    if (path === '/auth/logout' || path === '/auth/login') return json({ user, session: sessionFixture, message: 'OK' })
    if (path.startsWith('/bands/') && path.endsWith('/events')) {
      const response = details[path.slice(0, -'/events'.length)]
      return response instanceof Response ? response.clone() : json({ events: [] })
    }
    if (path.startsWith('/bands/')) return details[path] instanceof Response ? details[path].clone() : json({ band: details[path] })
    throw new Error(`Unexpected request ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})
afterEach(() => { cleanup(); clients.forEach((client) => client.clear()); focusManager.setFocused(undefined); vi.unstubAllGlobals(); document.documentElement.style.overflow = '' })

it('distinguishes loading from zero bands and keeps Logout available', async () => {
  const pending = deferred()
  fetchMock.mockImplementationOnce(async () => json({ user, session: sessionFixture })).mockImplementationOnce(() => pending.promise)
  mount()
  await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
  expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument()
  expect(screen.queryByText(/Share your username/)).not.toBeInTheDocument()
  await act(async () => pending.resolve(json({ bands: [] })))
  expect(await screen.findByText(/Share your username, @alex/)).toBeInTheDocument()
  expect(screen.getByText('You don’t belong to any bands yet.')).toBeInTheDocument()
  expect(screen.queryByRole('link', { name: /Members|Settings/ })).not.toBeInTheDocument()
  expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/account')
})

it('sorts names case-insensitively with ID ties and distinct duplicate destinations', async () => {
  list = [band(7, 'Zulu'), band(9, 'alpha'), band(2, 'Alpha'), band(3, 'Alpha')]
  mount()
  await screen.findByText('No upcoming invitations.')
  const links = within(screen.getByRole('navigation', { name: 'Primary' })).getAllByRole('link', { name: /Alpha|alpha|Zulu/ })
  expect(links.map((link) => link.getAttribute('href'))).toEqual(['/bands/2', '/bands/3', '/bands/9', '/bands/7'])
  expect(within(screen.getByRole('main')).getAllByRole('link').map((link) => link.textContent)).toEqual([
    'Zulu schedule', 'alpha schedule', 'Alpha schedule', 'Alpha schedule',
  ])
  expect(list.map((item) => item.bandId)).toEqual([7, 9, 2, 3])
})

it.each(['leader', 'member'])('uses detail authority for a direct %s workspace and switches to Schedule', async (role) => {
  list = [band(2, 'First', role === 'leader' ? 'member' : 'leader'), band(3, 'Second')]
  details = { '/bands/2': band(2, 'First', role), '/bands/3': band(3, 'Second') }
  const { router } = mount('/bands/2')
  await screen.findByRole('heading', { name: 'First' })
  expect(screen.getByText(role === 'leader' ? 'Leader' : 'Member')).toBeInTheDocument()
  expect(await screen.findByText('No upcoming events.')).toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', { name: 'Second' }))
  await screen.findByRole('heading', { name: 'Second' })
  expect(router.state.location.pathname).toBe('/bands/3')
  await act(() => router.navigate(-1))
  await screen.findByRole('heading', { name: 'First' })
  await act(() => router.navigate(1))
  await screen.findByRole('heading', { name: 'Second' })
})

it('supports drawer opening, Escape focus return, and destination focus after navigation', async () => {
  mobileViewport()
  list = [band(2, 'First')]; details['/bands/2'] = list[0]
  const { router } = mount()
  const menu = await screen.findByRole('button', { name: 'Open navigation' })
  await userEvent.click(menu)
  expect(menu).toHaveAttribute('aria-expanded', 'true')
  await waitFor(() => expect(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', { name: 'Datebook' })).toHaveFocus())
  await userEvent.keyboard('{Escape}')
  expect(menu).toHaveFocus()
  expect(menu).toHaveAttribute('aria-expanded', 'false')
  await userEvent.click(menu)
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', { name: 'First' }))
  await screen.findByRole('heading', { name: 'First' })
  expect(screen.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false')
  expect(screen.getByRole('main')).toHaveFocus()
  await act(() => router.navigate(-1))
  expect(screen.getByRole('button', { name: 'Open navigation' })).toHaveAttribute('aria-expanded', 'false')
})

function mobileViewport() {
  const media = { matches: false, addEventListener: vi.fn(), removeEventListener: vi.fn() }
  vi.stubGlobal('matchMedia', vi.fn((query) => query.includes('min-width') ? media : { ...media, matches: true }))
  return media
}

it('contains focus and restores background and scrolling on every dismissal and unmount', async () => {
  mobileViewport()
  document.documentElement.style.overflow = 'auto'
  mount()
  const trigger = await screen.findByRole('button', { name: 'Open navigation' })
  await userEvent.click(trigger)
  const drawer = screen.getByRole('dialog', { name: 'Navigation' })
  expect(within(drawer).getByText('BandOS')).toBeInTheDocument()
  expect(document.documentElement.style.overflow).toBe('hidden')
  expect(screen.getByRole('main')).toHaveAttribute('inert')
  expect(trigger.closest('header')).toHaveAttribute('inert')
  const close = within(drawer).getByRole('button', { name: 'Close navigation' })
  close.focus()
  expect(close).toHaveFocus()
  await userEvent.tab({ shift: true })
  expect(within(drawer).getByRole('link', { name: 'Create a band' })).toHaveFocus()
  await userEvent.tab()
  expect(close).toHaveFocus()
  await userEvent.click(close)
  expect(trigger).toHaveFocus()
  expect(document.documentElement.style.overflow).toBe('auto')
  expect(screen.getByRole('main')).not.toHaveAttribute('inert')
  await userEvent.click(trigger)
  fireEvent.click(screen.getByRole('dialog', { name: 'Navigation' }).parentElement)
  expect(trigger).toHaveFocus()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  await userEvent.click(trigger)
  cleanup()
  expect(document.documentElement.style.overflow).toBe('auto')
  document.documentElement.style.overflow = ''
})

it('clears the drawer on desktop switching and keeps the account menu mutually exclusive', async () => {
  const media = mobileViewport()
  mount()
  const trigger = await screen.findByRole('button', { name: 'Open navigation' })
  const account = screen.getByRole('button', { name: 'Account menu' })
  await userEvent.click(account)
  expect(account).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(trigger)
  expect(account).toHaveAttribute('aria-expanded', 'false')
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  // A modal makes the account trigger unavailable until navigation is dismissed.
  expect(account.closest('header')).toHaveAttribute('inert')
  await userEvent.keyboard('{Escape}')
  await userEvent.click(account)
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(account).toHaveAttribute('aria-expanded', 'true')
  await userEvent.click(trigger)
  const listener = media.addEventListener.mock.calls[0][1]
  await act(() => { media.matches = true; listener() })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(document.documentElement.style.overflow).toBe('')
  expect(screen.getByRole('main')).not.toHaveAttribute('inert')
  expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
  await act(() => { media.matches = false; listener() })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('refreshes list and active detail on tab return without repeating session bootstrap', async () => {
  list = [band(2, 'First')]; details['/bands/2'] = list[0]
  mount('/bands/2')
  await screen.findByRole('heading', { name: 'First' })
  list = [band(2, 'Renamed')]; details['/bands/2'] = list[0]
  await tabReturn()
  await screen.findByRole('heading', { name: 'Renamed' })
  expect(count('/users/me')).toBe(1)
  expect(count('/bands')).toBe(2)
  expect(count('/bands/2')).toBe(2)
})

it.each(['VALIDATION_ERROR', 'TOO_MANY_ATTEMPTS'])('does not retry %s list failures and offers contextual Retry', async (code) => {
  fetchMock.mockImplementationOnce(async () => json({ user, session: sessionFixture })).mockImplementationOnce(async () => failure(code, 400))
  mount()
  await screen.findAllByText('We couldn’t load your bands.')
  expect(screen.queryByText(/Share your username/)).not.toBeInTheDocument()
  expect(count('/bands')).toBe(1)
  await userEvent.click(within(screen.getByRole('main')).getByRole('button', { name: 'Retry' }))
  await screen.findByText(/Share your username/)
})

it('bounds transient retries and retains useful data on failed background refresh', async () => {
  list = [band(2, 'First')]; details['/bands/2'] = list[0]
  mount('/bands/2')
  await screen.findByRole('heading', { name: 'First' })
  details['/bands/2'] = failure('INTERNAL_ERROR', 503)
  await tabReturn()
  await screen.findByText('We couldn’t update this band.')
  expect(count('/bands/2')).toBe(3)
  expect(screen.getByRole('heading', { name: 'First' })).toBeInTheDocument()
  details['/bands/2'] = band(2, 'Recovered')
  await userEvent.click(within(screen.getByText('We couldn’t update this band.').closest('[role=alert]')).getByRole('button', { name: 'Retry' }))
  await screen.findByRole('heading', { name: 'Recovered' })
})

it.each(['0', '01', '-1', '1.2', '9007199254740992'])('does not request malformed band ID %s', async (id) => {
  mount(`/bands/${id}`)
  await screen.findByRole('heading', { name: 'Invalid band address' })
  expect(count(`/bands/${id}`)).toBe(0)
  expect(screen.getByRole('link', { name: 'Go home' })).toHaveAttribute('href', '/')
})

it.each([
  { currentUserRole: 'owner' }, { bandId: 3 }, { members: null },
  { members: [{ userId: 1, username: 'a', firstName: 'A', lastName: 'B', role: 'owner' }] },
])('rejects malformed detail without granting workspace context: %j', async (invalid) => {
  details['/bands/2'] = { ...band(2, 'Secret', 'leader'), ...invalid }
  mount('/bands/2')
  await screen.findByText('We couldn’t load this band.')
  expect(screen.queryByRole('heading', { name: 'Secret' })).not.toBeInTheDocument()
  expect(screen.queryByText('Leader')).not.toBeInTheDocument()
})

it('rejects malformed list shapes instead of showing zero bands', async () => {
  list = [band(2, 'First'), band(2, 'Duplicate ID')]
  mount()
  await screen.findAllByText('We couldn’t load your bands.')
  expect(screen.queryByText(/Share your username/)).not.toBeInTheDocument()
})

it.each(['', '/members'])('clears revoked context and band resources without restoring the band on %s', async (section) => {
  list = [band(2, 'Secret', 'leader')]; details['/bands/2'] = list[0]
  const { client } = mount(`/bands/2${section}`)
  await screen.findByRole('heading', { name: 'Secret' })
  client.setQueryData([...bandKeys.detail(2), 'events'], ['private event'])
  const oldList = deferred()
  const original = fetchMock.getMockImplementation()
  let hold = true
  fetchMock.mockImplementation((url, options) => {
    if (new URL(url).pathname.endsWith('/bands') && hold) { hold = false; return oldList.promise }
    return original(url, options)
  })
  list = []; details['/bands/2'] = failure('BAND_NOT_FOUND', 404)
  await tabReturn()
  await screen.findByRole('heading', { name: 'This band is no longer available' })
  await act(async () => oldList.resolve(json({ bands: [band(2, 'Secret', 'leader')] })))
  expect(screen.queryByText('Leader')).not.toBeInTheDocument()
  expect(screen.queryByRole('link', { name: 'Secret' })).not.toBeInTheDocument()
  expect(client.getQueryData([...bandKeys.detail(2), 'events'])).toBeUndefined()
  expect(client.getQueryData(bandKeys.detail(2))).toBeNull()
  expect(count('/bands/2')).toBe(2)
})

it('does not show an old band response after switching destinations', async () => {
  list = [band(2, 'Old'), band(3, 'Current')]; details['/bands/3'] = list[1]
  const pending = deferred(); const original = fetchMock.getMockImplementation()
  fetchMock.mockImplementation((url, options) => new URL(url).pathname.endsWith('/bands/2') ? pending.promise : original(url, options))
  mount('/bands/2')
  await screen.findByRole('link', { name: 'Current' })
  await userEvent.click(screen.getByRole('link', { name: 'Current' }))
  await screen.findByRole('heading', { name: 'Current' })
  await act(async () => pending.resolve(json({ band: list[0] })))
  expect(screen.queryByRole('heading', { name: 'Old' })).not.toBeInTheDocument()
})

it.each(['', '/members'])('expires during reads, discards late private results, and restores %s after Login', async (section) => {
  const pending = deferred(); const original = fetchMock.getMockImplementation()
  let expire = true
  fetchMock.mockImplementation((url, options) => {
    const path = new URL(url).pathname
    if (expire && path.endsWith('/bands')) return pending.promise
    if (expire && path.endsWith('/bands/2')) return Promise.resolve(failure('AUTHENTICATION_REQUIRED', 401))
    return original(url, options)
  })
  const { client, router } = mount(`/bands/2${section}?view=day#today`)
  await screen.findByRole('heading', { name: 'Login' })
  await act(async () => pending.resolve(json({ bands: [band(2, 'Old private')] })))
  expect(client.getQueryCache().findAll({ queryKey: ['private'] })).toHaveLength(0)
  expire = false; list = [band(2, 'Restored')]; details['/bands/2'] = list[0]
  fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'alex@example.com' } })
  fireEvent.change(screen.getByLabelText('Password'), { target: { value: 'password' } })
  await userEvent.click(screen.getByRole('button', { name: 'Log in' }))
  await screen.findByRole('heading', { name: 'Restored' })
  expect(router.state.location.pathname + router.state.location.search + router.state.location.hash).toBe(`/bands/2${section}?view=day#today`)
  expect(screen.queryByText('Old private')).not.toBeInTheDocument()
})

const member = (userId, firstName, lastName, username, role = 'member') =>
  ({ userId, firstName, lastName, username, role, instrumentIds: [1] })

it.each(['leader', 'member'])('shows the same sorted member structure for a %s without mutating cached membership', async (role) => {
  const members = [
    member(8, 'Zoe', 'Young', 'aaa'),
    member(7, 'Alex', 'Smith', 'Beta'),
    member(5, 'alex', 'smith', 'ALPHA'),
    member(4, 'Alex', 'Smith', 'alpha'),
    member(3, 'Zoe', 'Leader', 'zlead', 'leader'),
    member(2, 'Amy', 'Leader', 'alead', 'leader'),
    member(9, 'Bea', 'Jones', 'zzz'),
  ]
  list = [band(2, 'First', role === 'leader' ? 'member' : 'leader')]
  details['/bands/2'] = { ...band(2, 'First', role), members }
  const { client } = mount('/bands/2/members')
  const rows = within(await screen.findByRole('list', { name: 'Band members' })).getAllByRole('listitem')
  expect(rows.map((row) => row.querySelector('strong').textContent)).toEqual([
    'Amy Leader', 'Zoe Leader', 'Alex Smith', 'alex smith', 'Alex Smith', 'Bea Jones', 'Zoe Young',
  ])
  expect(rows.map((row) => row.querySelector('.member-username').textContent)).toEqual([
    '@alead', '@zlead', '@alpha', '@ALPHA', '@Beta', '@zzz', '@aaa',
  ])
  expect(rows.map((row) => row.querySelector('.member-role').textContent)).toEqual([
    'Leader', 'Leader', 'Member', 'Member', 'Member', 'Member', 'Member',
  ])
  expect(rows.map((row) => row.querySelector('.member-instruments').textContent)).toEqual([
    'Guitar', 'Guitar', 'Guitar', 'Guitar', 'Guitar', 'Guitar', 'Guitar',
  ])
  expect(client.getQueryData(bandKeys.detail(2)).members.map((item) => item.userId)).toEqual([8, 7, 5, 4, 3, 2, 9])
  expect(screen.queryByRole('button', { name: /Invite/ })).not.toBeInTheDocument()
  expect(screen.queryAllByRole('button', { name: /^Remove / })).toHaveLength(role === 'leader' ? members.filter((item) => item.role !== 'leader').length : 0)
  expect(Boolean(screen.queryByRole('button', { name: 'Add member' }))).toBe(role === 'leader')
  expect(screen.queryAllByRole('button', { name: /Edit instruments/ })).toHaveLength(role === 'leader' ? members.length : 0)
  expect(screen.queryByRole('link', { name: 'Add member' })).not.toBeInTheDocument()
  expect(Boolean(screen.queryByRole('link', { name: 'Settings' }))).toBe(role === 'leader')
  expect(screen.getByRole('link', { name: 'Members' })).toHaveAttribute('aria-current', 'page')
  expect(count('/bands/2/members')).toBe(0)
})

it('navigates to Members by keyboard, refreshes on re-entry, and switches bands to Schedule', async () => {
  list = [band(2, 'First', 'leader'), band(3, 'Second')]
  details['/bands/2'] = { ...list[0], members: [member(1, 'Old', 'Name', 'old')] }
  details['/bands/3'] = list[1]
  const { router } = mount('/bands/2')
  const link = await screen.findByRole('link', { name: 'Members' })
  link.focus()
  await userEvent.keyboard('{Enter}')
  await screen.findByText('@old')
  expect(screen.getByRole('main')).toHaveFocus()
  await userEvent.click(screen.getByRole('link', { name: 'Schedule' }))
  expect(screen.queryByRole('list', { name: 'Band members' })).not.toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', { name: 'Second' }))
  await screen.findByRole('heading', { name: 'Second' })
  details['/bands/2'] = { ...list[0], members: [member(2, 'Fresh', 'Name', 'fresh')] }
  await act(() => router.navigate('/bands/2/members'))
  await screen.findByText('@fresh')
  expect(screen.queryByText('@old')).not.toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('navigation', { name: 'Primary' })).getByRole('link', { name: 'Second' }))
  await screen.findByRole('heading', { name: 'Schedule' })
  expect(router.state.location.pathname).toBe('/bands/3')
})

it('keeps the shell usable during Members loading and shows a controlled empty membership', async () => {
  const pending = deferred(); const original = fetchMock.getMockImplementation()
  fetchMock.mockImplementation((url, options) => new URL(url).pathname.endsWith('/bands/2') ? pending.promise : original(url, options))
  mount('/bands/2/members')
  await screen.findByText('Loading band…')
  await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  expect(screen.getByRole('button', { name: 'Log out' })).toBeInTheDocument()
  expect(screen.queryByText('No active members to display.')).not.toBeInTheDocument()
  await act(async () => pending.resolve(json({ band: band(2, 'Empty', 'leader') })))
  await screen.findByText('No active members to display.')
  expect(screen.queryByRole('list', { name: 'Band members' })).not.toBeInTheDocument()
  expect(screen.queryByText('@alex')).not.toBeInTheDocument()
})

it('recovers an initial Members failure and retains members on failed tab refresh before Retry', async () => {
  details['/bands/2'] = failure('VALIDATION_ERROR', 400)
  mount('/bands/2/members')
  await screen.findByText('We couldn’t load this band.')
  expect(count('/bands/2')).toBe(1)
  expect(screen.queryByText('No active members to display.')).not.toBeInTheDocument()
  details['/bands/2'] = { ...band(2, 'First'), members: [member(1, 'Original', 'Member', 'original')] }
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByText('@original')
  details['/bands/2'] = failure('INTERNAL_ERROR', 503)
  await tabReturn()
  await screen.findByText('We couldn’t update this band.')
  expect(screen.getByText('@original')).toBeInTheDocument()
  expect(count('/bands/2')).toBe(4)
  details['/bands/2'] = { ...band(2, 'First'), members: [member(2, 'Updated', 'Member', 'updated')] }
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByText('@updated')
  expect(screen.queryByText('@original')).not.toBeInTheDocument()
  details['/bands/2'] = { ...band(2, 'First'), members: [] }
  await tabReturn()
  await screen.findByText('No active members to display.')
  expect(screen.queryByText('@updated')).not.toBeInTheDocument()
  expect(count('/users/me')).toBe(1)
})

it('handles a missing band on direct Members entry without exposing workspace links', async () => {
  details['/bands/2'] = failure('BAND_NOT_FOUND', 404)
  mount('/bands/2/members')
  await screen.findByRole('heading', { name: 'This band is no longer available' })
  expect(screen.queryByRole('navigation', { name: 'Band workspace' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('link', { name: 'Go home' }))
  await screen.findByText('You don’t belong to any bands yet.')
})

it('rejects malformed Members addresses without a targeted request', async () => {
  mount('/bands/01/members')
  await screen.findByRole('heading', { name: 'Invalid band address' })
  expect(count('/bands/01')).toBe(0)
})

it('rejects malformed membership instead of displaying partial or fabricated rows', async () => {
  details['/bands/2'] = { ...band(2, 'First'), members: [member(1, 'Valid', 'Name', 'valid'), { userId: 2 }] }
  mount('/bands/2/members')
  await screen.findByText('We couldn’t load this band.')
  expect(screen.queryByRole('list', { name: 'Band members' })).not.toBeInTheDocument()
  expect(screen.queryByText('No active members to display.')).not.toBeInTheDocument()
})

it('opens account access by keyboard, dismisses with Escape, outside click and Tab, and focuses Account after navigation', async () => {
  const { router } = mount()
  const trigger = await screen.findByRole('button', { name: 'Account menu' })
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  expect(screen.queryByRole('link', { name: 'Account' })).not.toBeInTheDocument()
  trigger.focus()
  await userEvent.keyboard('{Enter}')
  expect(screen.getByRole('link', { name: 'Account' })).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  await userEvent.tab()
  expect(screen.getByRole('button', { name: 'Log out' })).toHaveFocus()
  await userEvent.keyboard('{Escape}')
  expect(trigger).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  await userEvent.keyboard(' ')
  await userEvent.click(screen.getByRole('heading', { name: 'Personal datebook' }))
  expect(screen.getByRole('main')).toHaveFocus()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  trigger.focus()
  await userEvent.keyboard('{ArrowDown}')
  await userEvent.tab()
  await userEvent.tab()
  expect(trigger).toHaveAttribute('aria-expanded', 'false')
  trigger.focus()
  await userEvent.keyboard('{Enter}{Enter}')
  await screen.findByRole('heading', { name: 'Account' })
  expect(router.state.location.pathname).toBe('/account')
  expect(screen.getByRole('main')).toHaveFocus()
  expect(screen.getByRole('button', { name: 'Account menu' })).toHaveAttribute('aria-expanded', 'false')
  expect(within(screen.getByRole('navigation', { name: 'Primary' })).queryByRole('link', { name: 'Account' })).not.toBeInTheDocument()
})

it('reopens the logout failure surface after pending dismissal and lets the user retry', async () => {
  const { client } = mount()
  await userEvent.click(await screen.findByRole('button', { name: 'Account menu' }))
  await screen.findByText('You don’t belong to any bands yet.')
  const pending = deferred()
  const original = fetchMock.getMockImplementation()
  fetchMock.mockImplementation((url, options) => new URL(url).pathname.endsWith('/auth/logout') ? pending.promise : original(url, options))
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  expect(screen.getByRole('button', { name: 'Logging out…' })).toBeDisabled()
  await userEvent.keyboard('{Escape}')
  expect(screen.queryByRole('button', { name: 'Logging out…' })).not.toBeInTheDocument()
  await act(async () => pending.resolve(failure('INTERNAL_ERROR', 500)))
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t log you out. Try again.')
  expect(screen.getByRole('alert')).toHaveFocus()
  expect(screen.getByRole('button', { name: 'Account menu' })).toHaveAttribute('aria-expanded', 'true')
  expect(client.getQueryData(bandKeys.list)).toEqual([])
  fetchMock.mockImplementation(original)
  await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
  await screen.findByRole('heading', { name: 'Login' })
  expect(client.getQueryData(bandKeys.list)).toBeUndefined()
})

it.each(['', '/members', '/settings', '/events/invalid', '/events/invalid/edit', '/events/new'])('retains the selected parent band on %s', async (section) => {
  list = [band(2, 'First', 'leader')]; details['/bands/2'] = list[0]
  mount(`/bands/2${section}`)
  const nav = within(await screen.findByRole('navigation', { name: 'Primary' }))
  expect(await nav.findByRole('link', { name: 'First' })).toHaveAttribute('aria-current', 'page')
  expect(nav.getByRole('link', { name: 'Datebook' })).not.toHaveAttribute('aria-current')
})

it('gives authenticated recovery routes the same Datebook, bands, creation and account navigation', async () => {
  list = [band(2, 'First')]
  mount('/unknown')
  await screen.findByRole('heading', { name: 'Page not found' })
  const nav = within(screen.getByRole('navigation', { name: 'Primary' }))
  expect(await nav.findByRole('link', { name: 'First' })).toHaveAttribute('href', '/bands/2')
  expect(nav.getByRole('link', { name: 'Datebook' })).toHaveAttribute('href', '/')
  expect(nav.getByRole('link', { name: 'Create a band' })).toHaveAttribute('href', '/bands/new')
  expect(screen.queryByRole('button', { name: 'Log out' })).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  expect(screen.getByRole('link', { name: 'Account' })).toHaveAttribute('href', '/account')
})


it('allows navigation after a logout failure while retaining its account-menu retry', async () => {
  mobileViewport()
  mount()
  const account = await screen.findByRole('button', { name: 'Account menu' })
  await userEvent.click(account)
  const original = fetchMock.getMockImplementation()
  fetchMock.mockImplementation((url, options) => new URL(url).pathname.endsWith('/auth/logout') ? failure('INTERNAL_ERROR', 500) : original(url, options))
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  expect(await screen.findByRole('alert')).toHaveTextContent('We couldn’t log you out.')
  const trigger = screen.getByRole('button', { name: 'Open navigation' })
  await userEvent.click(trigger)
  expect(screen.getByRole('dialog', { name: 'Navigation' })).toBeInTheDocument()
  expect(trigger).toHaveAttribute('aria-expanded', 'true')
  expect(account).toHaveAttribute('aria-expanded', 'false')
  await userEvent.keyboard('{Escape}')
  await userEvent.click(account)
  expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument()
  expect(screen.getByRole('alert')).toHaveTextContent('We couldn’t log you out.')
})

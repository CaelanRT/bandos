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
import { bandKeys, eventKeys } from '../features/bands/queries.js'

const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera',
  email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: '2026-01-01T00:00:00.000Z', pending_email: null, created_at: 'opaque' }
const leader = { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1] }
const zoe = { userId: 20, username: 'zoe', firstName: 'Zoe', lastName: 'Smith', role: 'member', instrumentIds: [1] }
const ben = { userId: 21, username: 'ben', firstName: 'Ben', lastName: 'Smith', role: 'member', instrumentIds: [1] }
const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status = 400, details, headers) => new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status, headers })
const deferred = () => { let resolve; const promise = new Promise((done) => { resolve = done }); return { promise, resolve } }
const fetchMock = vi.fn()
let band, post, patchMember, postInstrument, clients, detailRead, listRead
const dialogDescriptors = Object.fromEntries(['showModal', 'close'].map((name) =>
  [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)]))
function mount(entries = ['/bands/2/members']) {
  const client = createBandosQueryClient()
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } })
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: entries, initialIndex: entries.length - 1 })
  render(<QueryClientProvider client={client}><SessionBoundary><RouterProvider router={router} /></SessionBoundary></QueryClientProvider>)
  return { client, router }
}
const posts = () => fetchMock.mock.calls.filter(([url, options]) => new URL(url).pathname.endsWith('/members') && options.method === 'POST')
const memberPatches = () => fetchMock.mock.calls.filter(([url, options]) => /\/members\/\d+$/.test(new URL(url).pathname) && options.method === 'PATCH')
const instrumentPosts = () => fetchMock.mock.calls.filter(([url, options]) => new URL(url).pathname.endsWith('/instruments') && options.method === 'POST')

async function enter(value = 'zoe', instruments = ['Guitar']) {
  fireEvent.change(await screen.findByLabelText('Add band member or user'), { target: { value } })
  const form = screen.getByRole('form', { name: 'Add member' })
  for (const name of instruments) {
    const checkbox = within(form).getByLabelText(name)
    if (!checkbox.checked) await userEvent.click(checkbox)
  }
}
async function submit() { await userEvent.click(screen.getByRole('button', { name: 'Add member', exact: true })) }

beforeEach(() => {
  clients = []
  band = {
    bandId: 2,
    name: 'The Band',
    currentUserRole: 'leader',
    version: 1,
    instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Drums' }],
    instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }],
    defaultLineup: null,
    isActive: true,
    createdAt: 'opaque',
    members: [leader],
  }
  detailRead = () => json({ band })
  listRead = () => json({ bands: [band] })
  post = (body) => {
    const base = body.username.toLowerCase() === 'zoe' ? zoe : ben
    const member = { ...base, instrumentIds: [...body.instrumentIds] }
    band = { ...band, version: band.version + 1, members: [...band.members, member] }
    return json({ member, band }, 201)
  }
  patchMember = (userId, body) => {
    const existing = band.members.find((member) => member.userId === userId)
    if (!existing) return failure('USER_NOT_FOUND', 404)
    const member = { ...existing, instrumentIds: [...body.instrumentIds] }
    band = {
      ...band,
      version: band.version + 1,
      members: band.members.map((item) => item.userId === userId ? member : item),
    }
    return json({ member, band }, 200)
  }
  postInstrument = (body) => {
    const existing = band.instruments.find((item) => item.name.toLowerCase() === body.name.toLowerCase())
    if (existing) return json({ instrument: existing, band }, 201)
    const instrument = { instrumentId: Math.max(...band.instruments.map((item) => item.instrumentId)) + 10, name: body.name }
    band = { ...band, version: band.version + 1, instruments: [...band.instruments, instrument] }
    return json({ instrument, band }, 201)
  }
  fetchMock.mockReset().mockImplementation(async (url, options) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return listRead()
    if (path === '/bands/2') return detailRead()
    if (path === '/bands/2/members' && options.method === 'POST') return post(JSON.parse(options.body))
    const memberMatch = path.match(/^\/bands\/2\/members\/(\d+)$/)
    if (memberMatch && options.method === 'PATCH') return patchMember(Number(memberMatch[1]), JSON.parse(options.body))
    if (path === '/bands/2/instruments' && options.method === 'POST') return postInstrument(JSON.parse(options.body))
    if (path.startsWith('/auth/')) return json({ user, session: sessionFixture, message: 'OK' })
    throw new Error(`Unexpected request ${options?.method ?? 'GET'} ${path}`)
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

it('adds two users consecutively with exact trimmed bodies, instruments, ordered unique rows, clearing and focus', async () => {
  mount(); await screen.findByLabelText('Add band member or user')
  const addForm = screen.getByRole('form', { name: 'Add member' })
  for (const [name, instruments] of [['  zoe  ', ['Guitar', 'Drums']], [' ben ', ['Drums']]]) {
    await userEvent.type(screen.getByLabelText('Add band member or user'), name)
    for (const instrument of instruments) await userEvent.click(within(addForm).getByLabelText(instrument))
    await userEvent.keyboard('{Enter}')
    await screen.findByText(`@${name.trim()} added to the band.`)
    await waitFor(() => expect(screen.getByLabelText('Add band member or user')).toHaveFocus())
    expect(screen.getByLabelText('Add band member or user')).toHaveValue('')
    expect(screen.getByLabelText('Add band member or user')).toHaveAttribute('aria-invalid', 'false')
    expect(within(addForm).getByLabelText('Guitar')).not.toBeChecked()
    expect(within(addForm).getByLabelText('Drums')).not.toBeChecked()
  }
  expect(posts().map(([, options]) => JSON.parse(options.body))).toEqual([
    { username: 'zoe', instrumentIds: [1, 2], expectedVersion: 1 },
    { username: 'ben', instrumentIds: [2], expectedVersion: 2 },
  ])
  expect(posts().every(([, options]) => Boolean(options.headers.get('Idempotency-Key')))).toBe(true)
  const rows = within(screen.getByRole('list', { name: 'Band members' })).getAllByRole('listitem')
  expect(rows.map((row) => [
    row.querySelector('strong').textContent,
    row.querySelector('.member-username').textContent,
    row.querySelector('.member-role').textContent,
    row.querySelector('.member-instruments').textContent,
  ])).toEqual([
    ['Alex Rivera', '@alex', 'Leader', 'Guitar'],
    ['Ben Smith', '@ben', 'Member', 'Drums'],
    ['Zoe Smith', '@zoe', 'Member', 'Drums, Guitar'],
  ])
  expect(screen.queryByText(/alex@example\.com/)).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Cancel' })).not.toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Add member' })).toBeEnabled()
})

it('requires at least one instrument on initial member addition and keeps username when invalid', async () => {
  mount(); await screen.findByLabelText('Add band member or user')
  fireEvent.change(screen.getByLabelText('Add band member or user'), { target: { value: 'zoe' } })
  await submit()
  expect(await screen.findByText('Select at least one instrument.')).toBeInTheDocument()
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
  const fieldset = screen.getByRole('group', { name: 'Eligible instruments' })
  expect(fieldset).toHaveFocus()
  expect(fieldset).toHaveAttribute('aria-invalid', 'true')
  expect(fieldset).toHaveAttribute('aria-describedby', expect.stringContaining('member-instruments-error'))
  expect(posts()).toHaveLength(0)
})

it('preserves member input and selections while adding a custom instrument inline and adopts returned band version', async () => {
  mount(); await screen.findByLabelText('Add band member or user')
  await enter('zoe', ['Guitar'])
  const addForm = screen.getByRole('form', { name: 'Add member' })
  await userEvent.click(within(addForm).getByRole('button', { name: 'Add custom instrument' }))
  const dialog = screen.getByRole('dialog', { name: 'Add custom instrument' })
  await userEvent.type(within(dialog).getByLabelText('Custom instrument name'), 'Synth')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))
  await screen.findByText(/Synth added to this band’s catalog and selected/)
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
  expect(within(addForm).getByLabelText('Guitar')).toBeChecked()
  expect(within(addForm).getByLabelText('Synth')).toBeChecked()
  expect(instrumentPosts()).toHaveLength(1)
  expect(JSON.parse(instrumentPosts()[0][1].body)).toEqual({ name: 'Synth', expectedVersion: 1 })
  await submit()
  await screen.findByText('@zoe added to the band.')
  expect(JSON.parse(posts()[0][1].body)).toEqual({ username: 'zoe', instrumentIds: [1, 12], expectedVersion: 2 })
  expect(screen.getByText('Guitar, Synth')).toBeInTheDocument()
})

it('allows leader self-editing with custom band IDs and clearing eligibility to empty without losing issued assignments', async () => {
  band = {
    ...band,
    instruments: [{ instrumentId: 101, name: 'Guitar' }, { instrumentId: 102, name: 'Baritone Sax' }],
    instrumentation: [{ slotId: 1, instrumentId: 102, label: 'Baritone Sax', position: 0 }],
    members: [{ ...leader, instrumentIds: [] }, { ...zoe, instrumentIds: [101] }],
  }
  const { client } = mount()
  await screen.findByRole('list', { name: 'Band members' })
  client.setQueryData(eventKeys.list(2), [{ eventId: 99, name: 'Existing Show' }])
  expect(screen.getByText(/Existing issued event assignments remain unchanged/)).toBeInTheDocument()
  expect(screen.getByText('No eligible instruments')).toBeInTheDocument()

  // Leader edits own eligibility using band-scoped custom instrument ID.
  await userEvent.click(screen.getByRole('button', { name: 'Edit instruments for Alex Rivera' }))
  const editForm = screen.getByRole('form', { name: 'Edit instruments for Alex Rivera' })
  await userEvent.click(within(editForm).getByLabelText('Baritone Sax'))
  await userEvent.click(within(editForm).getByLabelText('Guitar'))
  await userEvent.click(within(editForm).getByRole('button', { name: 'Save instruments' }))
  await screen.findByText('Updated eligible instruments for Alex Rivera.')
  await waitFor(() => expect(screen.getByRole('button', { name: 'Edit instruments for Alex Rivera' })).toHaveFocus())
  expect(JSON.parse(memberPatches()[0][1].body)).toEqual({ instrumentIds: [102, 101], expectedVersion: 1 })
  expect(memberPatches()[0][1].headers.get('Idempotency-Key')).toBeTruthy()
  expect(screen.getByText('Baritone Sax, Guitar')).toBeInTheDocument()
  // Event cache is invalidated for refresh without inventing local removals.
  expect(client.getQueryState(eventKeys.list(2)).isInvalidated).toBe(true)
  expect(client.getQueryData(eventKeys.list(2))).toEqual([{ eventId: 99, name: 'Existing Show' }])

  // Leader clears Zoe's eligibility completely (empty instrumentIds array allowed on PATCH).
  await userEvent.click(screen.getByRole('button', { name: 'Edit instruments for Zoe Smith' }))
  const zoeForm = screen.getByRole('form', { name: 'Edit instruments for Zoe Smith' })
  await userEvent.click(within(zoeForm).getByLabelText('Guitar'))
  await userEvent.click(within(zoeForm).getByRole('button', { name: 'Save instruments' }))
  await screen.findByText('Updated eligible instruments for Zoe Smith.')
  expect(JSON.parse(memberPatches()[1][1].body)).toEqual({ instrumentIds: [], expectedVersion: 2 })
  expect(screen.getByText('No eligible instruments')).toBeInTheDocument()
})

it('preserves member eligibility selections across inline custom instrument creation and adopts version', async () => {
  band = { ...band, members: [leader, { ...zoe, instrumentIds: [1] }] }
  mount()
  await screen.findByRole('list', { name: 'Band members' })
  await userEvent.click(screen.getByRole('button', { name: 'Edit instruments for Zoe Smith' }))
  const editForm = screen.getByRole('form', { name: 'Edit instruments for Zoe Smith' })
  await userEvent.click(within(editForm).getByLabelText('Drums'))
  await userEvent.click(within(editForm).getByRole('button', { name: 'Add custom instrument for Zoe Smith' }))
  const dialog = screen.getByRole('dialog', { name: 'Add custom instrument' })
  await userEvent.type(within(dialog).getByLabelText('Custom instrument name'), 'Keys')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))
  await screen.findByText(/Keys added to this band’s catalog and selected/)
  expect(within(editForm).getByLabelText('Guitar')).toBeChecked()
  expect(within(editForm).getByLabelText('Drums')).toBeChecked()
  expect(within(editForm).getByLabelText('Keys')).toBeChecked()
  await userEvent.click(within(editForm).getByRole('button', { name: 'Save instruments' }))
  await screen.findByText('Updated eligible instruments for Zoe Smith.')
  expect(JSON.parse(memberPatches()[0][1].body)).toEqual({ instrumentIds: [1, 2, 12], expectedVersion: 2 })
})

it('recovers stale and uncertain member eligibility edits and handles permission loss cleanly', async () => {
  band = { ...band, members: [leader, { ...zoe, instrumentIds: [1] }] }
  mount()
  await screen.findByRole('list', { name: 'Band members' })
  await userEvent.click(screen.getByRole('button', { name: 'Edit instruments for Zoe Smith' }))
  const editForm = screen.getByRole('form', { name: 'Edit instruments for Zoe Smith' })
  await userEvent.click(within(editForm).getByLabelText('Drums'))

  // Stale version keeps draft and reloads explicitly on confirmation.
  const originalPatch = patchMember
  patchMember = () => failure('STALE_VERSION', 409)
  await userEvent.click(within(editForm).getByRole('button', { name: 'Save instruments' }))
  await screen.findByRole('button', { name: 'Reload latest' })
  expect(within(editForm).getByLabelText('Drums')).toBeChecked()
  band = { ...band, version: 3, members: [leader, { ...zoe, instrumentIds: [2] }] }
  await userEvent.click(screen.getByRole('button', { name: 'Reload latest' }))
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes and reload' }))
  await waitFor(() => expect(within(editForm).getByLabelText('Guitar')).not.toBeChecked())
  expect(within(editForm).getByLabelText('Drums')).toBeChecked()

  // Uncertain 500 replays with the exact same body and Idempotency-Key.
  await userEvent.click(within(editForm).getByLabelText('Guitar'))
  patchMember = () => failure('INTERNAL_ERROR', 500)
  await userEvent.click(within(editForm).getByRole('button', { name: 'Save instruments' }))
  await screen.findByRole('button', { name: 'Retry same request' })
  patchMember = originalPatch
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByText('Updated eligible instruments for Zoe Smith.')
  const patches = memberPatches()
  expect(patches[2][1].body).toBe(patches[1][1].body)
  expect(patches[2][1].headers.get('Idempotency-Key')).toBe(patches[1][1].headers.get('Idempotency-Key'))

  // Permission loss closes editor and removes management controls.
  await userEvent.click(screen.getByRole('button', { name: 'Edit instruments for Zoe Smith' }))
  patchMember = () => { band = { ...band, currentUserRole: 'member' }; return failure('LEADER_REQUIRED', 403) }
  await userEvent.click(screen.getByRole('button', { name: 'Save instruments' }))
  await screen.findByText(/Your permissions changed/)
  await waitFor(() => expect(screen.queryByRole('button', { name: /Edit instruments/ })).not.toBeInTheDocument())
  expect(screen.queryByRole('form', { name: 'Add member' })).not.toBeInTheDocument()
})

it('focuses once from creation state, while normal visits and background refresh keep route focus', async () => {
  const { router, client } = mount([{ pathname: '/bands/2/members', state: { openAddMember: true } }])
  await waitFor(() => expect(screen.getByLabelText('Add band member or user')).toHaveFocus())
  await waitFor(() => expect(router.state.location.state?.openAddMember).toBeUndefined())
  await waitFor(() => expect(screen.getByLabelText('Add band member or user')).toHaveFocus())
  const link = screen.getByRole('link', { name: 'Datebook' })
  link.focus()
  await act(() => client.invalidateQueries({ queryKey: bandKeys.detail(2) }))
  expect(link).toHaveFocus()
  // A later history replacement must not replay the consumed creation handoff.
  await act(() => router.navigate('/bands/2/members', { replace: true, state: {} }))
  link.focus()
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(link).toHaveFocus()
  await act(() => router.navigate('/bands/2'))
  await act(() => router.navigate('/bands/2/members'))
  expect(await screen.findByLabelText('Add band member or user')).toHaveValue('')
  expect(screen.getByLabelText('Add band member or user')).not.toHaveFocus()
})

it('never exposes addition or instrument editing to ordinary members, including with a creation marker', async () => {
  band.currentUserRole = 'member'
  mount([{ pathname: '/bands/2/members', state: { openAddMember: true } }])
  await screen.findByRole('heading', { name: 'Members' })
  expect(screen.getByText('Guitar')).toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add member' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Edit instruments/ })).not.toBeInTheDocument()
  expect(screen.queryByLabelText('Add band member or user')).not.toBeInTheDocument()
})

it('validates trimmed 3–50 JS characters on blur/edit and submit without invented restrictions', async () => {
  mount(); await screen.findByLabelText('Add band member or user')
  const input = screen.getByLabelText('Add band member or user')
  expect(input).toHaveAttribute('aria-invalid', 'false')
  fireEvent.blur(input)
  expect(await screen.findByText('Enter a username.')).toBeInTheDocument()
  for (const [value, error] of [[' ab ', 'Use at least 3 characters.'], ['😀'.repeat(25) + 'a', 'Use 50 characters or fewer.']]) {
    await enter(value); await submit()
    expect(screen.getByText(error)).toBeInTheDocument()
    expect(input).toHaveFocus()
  }
  expect(posts()).toHaveLength(0)
  const username = '😀'.repeat(25)
  post = (body) => { const member = { ...zoe, username, instrumentIds: [...body.instrumentIds] }; band.members.push(member); return json({ member, band }, 201) }
  await enter(' ' + username + ' '); await submit()
  await screen.findByText(`@${username} added to the band.`)
  expect(JSON.parse(posts()[0][1].body)).toEqual({ username, instrumentIds: [1], expectedVersion: 1 })
})

it.each([['USER_NOT_FOUND', 404, 'No active verified account found with that username.', 'unknown'],
  ['MEMBER_ALREADY_EXISTS', 409, 'That person is already in this band.', 'alex'],
  ['USER_ALREADY_IN_BAND', 409, 'That person is already in this band.', 'zoe']])
('preserves and focuses %s inline errors for %s without appending a member', async (code, status, message, name) => {
  post = () => failure(code, status)
  mount(); await screen.findByLabelText('Add band member or user'); await enter(name, ['Guitar', 'Drums']); await submit()
  expect(await screen.findByText(message)).toBeInTheDocument()
  await waitFor(() => expect(screen.getByLabelText('Add band member or user')).toHaveFocus())
  expect(screen.getByLabelText('Add band member or user')).toHaveValue(name)
  const addForm = screen.getByRole('form', { name: 'Add member' })
  expect(within(addForm).getByLabelText('Guitar')).toBeChecked()
  expect(within(addForm).getByLabelText('Drums')).toBeChecked()
  expect(screen.getByLabelText('Add band member or user')).toHaveAttribute('aria-describedby', expect.stringContaining('member-username-error'))
  expect(within(screen.getByRole('list', { name: 'Band members' })).getAllByRole('listitem')).toHaveLength(1)
  expect(posts()).toHaveLength(1)
})

it('maps backend username, instrumentIds and form validation and honors rate limiting', async () => {
  post = () => failure('VALIDATION_ERROR', 400, [
    { field: 'username', message: 'Invalid username.' },
    { field: 'instrumentIds.0', message: 'Instrument does not belong to this band.' },
    { field: 'other', message: 'Other error.' },
  ])
  mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  expect(await screen.findByText('Invalid username.')).toBeInTheDocument()
  expect(screen.getByText('Instrument does not belong to this band.')).toBeInTheDocument()
  expect(screen.getByText('Other error.')).toBeInTheDocument()
  post = () => failure('TOO_MANY_ATTEMPTS', 429, undefined, { 'Retry-After': '3600' })
  await submit(); await screen.findByText(/Too many attempts. Try again after/)
  await submit(); expect(posts()).toHaveLength(2)
})

it('guards SPA links, Back and unload while dirty; keeps edits or discards', async () => {
  const { router } = mount(['/', '/bands/2/members']); await screen.findByLabelText('Add band member or user'); await enter()
  const unload = new Event('beforeunload', { cancelable: true }); window.dispatchEvent(unload)
  expect(unload.defaultPrevented).toBe(true)
  for (const navigate of [() => userEvent.click(screen.getByRole('link', { name: 'Datebook' })), () => act(() => router.navigate(-1))]) {
    await navigate(); await screen.findByRole('dialog')
    expect(screen.getByRole('button', { name: 'Keep editing' })).toHaveFocus()
    await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
    expect(router.state.location.pathname).toBe('/bands/2/members')
  }
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes' }))
  expect(router.state.location.pathname).toBe('/')
})

it('prevents overlapping submissions and leaving during a pending write', async () => {
  const pending = deferred(); post = () => pending.promise
  mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  fireEvent.submit(screen.getByRole('form', { name: 'Add member' }))
  expect(posts()).toHaveLength(1)
  expect(screen.getByLabelText('Add band member or user')).toBeDisabled()
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  expect(await screen.findByRole('dialog')).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled()
  await act(async () => pending.resolve(failure('USER_NOT_FOUND', 404)))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Discard changes' })).toBeEnabled())
  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
})

it.each(['network', 'server', 'malformed', 'wrong-status', 'wrong-user'])('recovers uncertain %s additions through same-intent replay', async (kind) => {
  post = () => {
    band.members.push(zoe)
    if (kind === 'network') throw new TypeError('Connection lost')
    if (kind === 'server') return failure('INTERNAL_ERROR', 500)
    if (kind === 'wrong-status') return json({ member: zoe })
    if (kind === 'wrong-user') return json({ member: ben, band }, 201)
    return json({ member: {}, band }, 201)
  }
  mount(); await screen.findByLabelText('Add band member or user'); await enter(' ZOE '); await submit()
  await screen.findByRole('button', { name: 'Retry same request' })
  expect(screen.queryByText(/added to the band/)).not.toBeInTheDocument()
  expect(screen.getByLabelText('Add band member or user')).toHaveValue(' ZOE ')
  expect(screen.getByLabelText('Add band member or user')).toBeDisabled()
  expect(posts()).toHaveLength(1)
  post = () => json({ member: zoe, band }, 201)
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByText('@zoe added to the band.')
  expect(posts()).toHaveLength(2)
  expect(posts()[1][1].body).toBe(posts()[0][1].body)
  expect(posts()[1][1].headers.get('Idempotency-Key')).toBe(posts()[0][1].headers.get('Idempotency-Key'))
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('')
})

it.each([false, true])('suppresses denied controls while refreshing permissions, with refresh failure=%s', async (fails) => {
  const check = deferred()
  post = () => { detailRead = () => check.promise; return failure('LEADER_REQUIRED', 403) }
  const { client } = mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  await screen.findByText('Checking your permissions…')
  expect(screen.queryByLabelText('Add band member or user')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Add member' })).not.toBeInTheDocument()
  expect(screen.getByText(/Your permissions changed/)).toBeInTheDocument()
  band.currentUserRole = 'member'
  await act(async () => check.resolve(fails ? failure('INTERNAL_ERROR', 503) : json({ band })))
  if (fails) {
    await screen.findByRole('button', { name: 'Retry permissions' })
    expect(screen.queryByRole('button', { name: 'Add member' })).not.toBeInTheDocument()
    detailRead = () => json({ band })
    await userEvent.click(screen.getByRole('button', { name: 'Retry permissions' }))
  }
  await waitFor(() => expect(client.getQueryData(bandKeys.detail(2)).currentUserRole).toBe('member'))
  expect(screen.queryByRole('button', { name: 'Add member' })).not.toBeInTheDocument()
})

it('closes a dirty form with an explanation when a background read revokes leadership', async () => {
  const { client } = mount(); await screen.findByLabelText('Add band member or user'); await enter()
  band = { ...band, currentUserRole: 'member' }
  await act(() => client.invalidateQueries({ queryKey: bandKeys.detail(2) }))
  expect(await screen.findByText(/Your permissions changed/)).toBeInTheDocument()
  expect(screen.queryByLabelText('Add band member or user')).not.toBeInTheDocument()
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('clears inaccessible band context and resources after BAND_NOT_FOUND', async () => {
  post = () => { listRead = () => json({ bands: [] }); return failure('BAND_NOT_FOUND', 404) }
  const { client } = mount(); await screen.findByLabelText('Add band member or user'); await enter()
  client.setQueryData([...bandKeys.detail(2), 'future-resource'], ['private'])
  await submit()
  await screen.findByRole('heading', { name: 'This band is no longer available' })
  expect(client.getQueryData([...bandKeys.detail(2), 'future-resource'])).toBeUndefined()
  expect(client.getQueryData(bandKeys.list)).toEqual([])
  expect(screen.queryByLabelText('Add band member or user')).not.toBeInTheDocument()
})

it('expires without a dirty prompt or mutation replay', async () => {
  post = () => failure('AUTHENTICATION_REQUIRED', 401)
  const { router, client } = mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  await screen.findByRole('heading', { name: 'Login' })
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(client.getQueryCache().findAll({ queryKey: ['private'] })).toHaveLength(0)
  expect(router.state.location.state.destination).toBe('/bands/2/members')
  expect(posts()).toHaveLength(1)
})

it('does not repopulate private data after logout with a late successful addition', async () => {
  const pending = deferred(); post = () => pending.promise
  const { client } = mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  await userEvent.click(screen.getByRole('button', { name: 'Account menu' }))
  await userEvent.click(screen.getByRole('button', { name: 'Log out' }))
  await screen.findByRole('heading', { name: 'Login' })
  await act(async () => pending.resolve(json({ member: zoe, band }, 201)))
  expect(client.getQueryCache().findAll({ queryKey: ['private'] })).toHaveLength(0)
})

it('cancels older detail reads so they cannot erase a confirmed addition, and deduplicates returned IDs', async () => {
  const { client } = mount(); await screen.findByLabelText('Add band member or user'); await enter()
  const old = deferred(); let calls = 0
  detailRead = () => ++calls === 1 ? old.promise : json({ band })
  let refresh
  act(() => { refresh = client.invalidateQueries({ queryKey: bandKeys.detail(2) }) })
  await submit(); await screen.findByText('@zoe added to the band.')
  await act(async () => { old.resolve(json({ band: { ...band, members: [leader] } })); await refresh })
  expect(client.getQueryData(bandKeys.detail(2)).members.map((member) => member.userId)).toEqual([17, 20])
  post = () => json({ member: zoe, band }, 201)
  await enter(); await submit(); await screen.findByText('@zoe added to the band.')
  expect(within(screen.getByRole('list', { name: 'Band members' })).getAllByText('@zoe')).toHaveLength(1)
})

it('retains confirmed addition when revalidation fails', async () => {
  post = () => { band = { ...band, version: 2, members: [leader, zoe] }; listRead = () => failure('INTERNAL_ERROR', 503); return json({ member: zoe, band }, 201) }
  mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  await screen.findByText('@zoe added to the band.')
  await screen.findByText('We couldn’t update your bands.')
  expect(screen.getByText('@zoe')).toBeInTheDocument()
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('')
  expect(screen.queryByText(/couldn’t confirm/)).not.toBeInTheDocument()
})

it('retains the original intent when attempted navigation follows response loss', async () => {
  post = () => failure('INTERNAL_ERROR', 500)
  const { router } = mount(); await enter(); await submit()
  await screen.findByRole('button', { name: 'Retry same request' })
  expect(screen.getByLabelText('Add band member or user')).toBeDisabled()
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  expect(await screen.findByRole('dialog', { name: 'Recover your previous save' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled()
  expect(router.state.location.pathname).toBe('/bands/2/members')
  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
  post = () => { band.members.push(zoe); return json({ member: zoe, band }, 201) }
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByText('@zoe added to the band.')
  expect(posts()[1][1].body).toBe(posts()[0][1].body)
  expect(posts()[1][1].headers.get('Idempotency-Key')).toBe(posts()[0][1].headers.get('Idempotency-Key'))
})

it('preserves current Members context when its active navigation link is clicked', async () => {
  const { router } = mount(); await screen.findByLabelText('Add band member or user'); await enter()
  const key = router.state.location.key
  await userEvent.click(screen.getByRole('link', { name: 'Members' }))
  expect(router.state.location.key).toBe(key)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
})

it('resumes requested navigation after a confirmed pending addition', async () => {
  const pending = deferred(); post = () => pending.promise
  const { router } = mount(); await screen.findByLabelText('Add band member or user'); await enter(); await submit()
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  await screen.findByRole('dialog')
  band.members.push(zoe)
  await act(async () => pending.resolve(json({ member: zoe, band }, 201)))
  await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
})

it('keeps same-intent recovery after cancelling navigation', async () => {
  post = () => { detailRead = () => failure('INTERNAL_ERROR', 503); return failure('INTERNAL_ERROR', 500) }
  mount(); await enter(); await submit()
  await screen.findByRole('button', { name: 'Retry same request' })
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  expect(screen.getByRole('button', { name: 'Add member' })).toBeDisabled()
  expect(screen.getByLabelText('Add band member or user')).toHaveValue('zoe')
  detailRead = () => json({ band })
  expect(screen.getByRole('button', { name: 'Retry same request' })).toBeEnabled()
  expect(posts()).toHaveLength(1)
})

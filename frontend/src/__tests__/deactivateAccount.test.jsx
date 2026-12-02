// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { createBandosQueryClient } from '../app/queryClient.js'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { bandKeys } from '../features/bands/queries.js'

const fetchMock = vi.fn()
const user = { user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera',
  email: 'alex@example.com', plan: 'free', is_active: true, version: 1, email_verified_at: '2026-09-03T10:05:00Z', pending_email: null, created_at: '2026-09-03T10:00:00Z' }
const response = (body, status = 200) => new Response(JSON.stringify(body), { status })
const currentUser = (overrides = {}) => response({ data: { user: { ...user, ...overrides }, session: sessionFixture } })
const bands = (list = []) => response({ data: { bands: list } })
const failure = (code, status = 401, details) => response({ error: { code, message: code, ...(details !== undefined ? { details } : {}) } }, status)
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function renderAccount() {
  const router = createMemoryRouter(routes, { initialEntries: ['/', '/account'], initialIndex: 1 })
  const client = createBandosQueryClient()
  render(<QueryClientProvider client={client}><SessionBoundary>
    <RouterProvider router={router} />
  </SessionBoundary></QueryClientProvider>)
  return { router, client }
}

async function openDialog() {
  await screen.findByRole('heading', { name: 'Account' })
  const trigger = screen.getByRole('button', { name: 'Deactivate account' })
  await userEvent.click(trigger)
  return { trigger, dialog: screen.getByRole('dialog') }
}

beforeAll(() => {
  vi.stubGlobal('fetch', fetchMock)
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
})
beforeEach(() => {
  fetchMock.mockReset()
  fetchMock.mockImplementation((url) => Promise.resolve(url.endsWith('/bands') ? bands() : currentUser()))
})
afterEach(cleanup)

it('explains the effects and returns focus on Cancel and Escape', async () => {
  renderAccount()
  const { trigger, dialog } = await openDialog()
  expect(dialog).toHaveTextContent('@alex')
  expect(dialog).toHaveTextContent('Your access will end on all devices')
  expect(dialog).toHaveTextContent('current band memberships, upcoming event assignments, and open-poll participation')
  expect(dialog).toHaveTextContent('Historical band, event, and closed-poll records will remain')
  expect(dialog).toHaveTextContent('Bands you lead are not deleted automatically')
  expect(within(dialog).getByLabelText('Current password')).toHaveFocus()
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'ephemeral')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
  await userEvent.click(trigger)
  const reopened = screen.getByRole('dialog')
  expect(within(reopened).getByLabelText('Current password')).toHaveValue('')
  await userEvent.keyboard('{Escape}')
  // jsdom does not implement the native dialog cancel event.
  reopened.dispatchEvent(new Event('cancel', { bubbles: true, cancelable: true }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(trigger).toHaveFocus()
  expect(fetchMock.mock.calls.some(([, options]) => options.method === 'DELETE')).toBe(false)
})

it('blocks an empty password, keeps a wrong password correctable, and sends the exact untrimmed body with a UUID key', async () => {
  renderAccount()
  const { dialog } = await openDialog()
  const password = within(dialog).getByLabelText('Current password')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  expect(password).toHaveAttribute('aria-describedby', 'deactivate-password-error')
  expect(password).toHaveFocus()
  expect(fetchMock.mock.calls.some(([, options]) => options.method === 'DELETE')).toBe(false)
  fetchMock.mockImplementation((url, options) => Promise.resolve(options.method === 'DELETE'
    ? failure('INVALID_CREDENTIALS') : url.endsWith('/bands') ? bands() : currentUser()))
  await userEvent.type(password, ' wrong ')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  const passwordError = await within(dialog).findByText('That password is incorrect. Try again.')
  expect(passwordError).toHaveFocus()
  expect(password).toHaveValue(' wrong ')
  expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument()
  const deletes = fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')
  expect(deletes).toHaveLength(1)
  expect(JSON.parse(deletes[0][1].body)).toEqual({ expectedVersion: 1, password: ' wrong ' })
  expect(deletes[0][1].headers.get('Idempotency-Key')).toMatch(UUID_PATTERN)
})

it('ends the session on AUTHENTICATION_REQUIRED without claiming deactivation', async () => {
  const { router, client } = renderAccount()
  const { dialog } = await openDialog()
  client.setQueryData(bandKeys.detail(8), { bandId: 8, members: [] })
  fetchMock.mockImplementation((url, options) => Promise.resolve(options.method === 'DELETE'
    ? failure('AUTHENTICATION_REQUIRED', 401) : url.endsWith('/bands') ? bands() : currentUser()))
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument()
  expect(screen.getByText('Your session expired. Log in to continue.')).toBeInTheDocument()
  expect(screen.queryByText(/deactivated/i)).not.toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/login')
  expect(client.getQueryData(bandKeys.detail(8))).toBeUndefined()
})

it('renders blocking owned bands with safe Settings links, supports transfer and return, and requires a deliberate later submit', async () => {
  const leaderMember = { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1] }
  const successorMember = { userId: 22, username: 'jamie', firstName: 'Jamie', lastName: 'Chen', role: 'member', instrumentIds: [1] }
  let brassBand = {
    bandId: 10, name: 'Midnight Brass', currentUserRole: 'leader', version: 3, isActive: true, createdAt: '2026-09-03T10:00:00Z',
    instruments: [{ instrumentId: 1, name: 'Trumpet' }],
    instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Trumpet', position: 0 }],
    defaultLineup: null,
    members: [leaderMember, successorMember],
  }
  let quartetBand = {
    bandId: 14, name: 'Velvet Quartet', currentUserRole: 'leader', version: 2, isActive: true, createdAt: '2026-09-03T10:00:00Z',
    instruments: [{ instrumentId: 2, name: 'Violin' }],
    instrumentation: [{ slotId: 2, instrumentId: 2, label: 'Violin', position: 0 }],
    defaultLineup: null,
    members: [leaderMember],
  }
  let blocking = [{ bandId: 10, name: 'Midnight Brass' }, { bandId: 14, name: 'Velvet Quartet' }]

  fetchMock.mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me' && options.method === 'DELETE') {
      if (blocking.length > 0) {
        return failure('LEADERSHIP_TRANSFER_REQUIRED', 409, { bands: blocking })
      }
      return response({ data: { message: 'Account deactivated' } })
    }
    if (path === '/users/me') return currentUser()
    if (path === '/bands') return bands([brassBand, quartetBand].filter(Boolean))
    if (path === '/bands/10') return response({ data: { band: brassBand } })
    if (path === '/bands/10/events') return response({ data: { events: [] } })
    if (path === '/bands/10/ownership' && options.method === 'POST') {
      brassBand = {
        ...brassBand,
        version: brassBand.version + 1,
        currentUserRole: 'member',
        members: brassBand.members.map((item) => ({ ...item, role: item.userId === 22 ? 'leader' : 'member' })),
      }
      blocking = blocking.filter((item) => item.bandId !== 10)
      return response({ data: { band: brassBand } })
    }
    if (path === '/bands/14') return response({ data: { band: quartetBand } })
    if (path === '/bands/14/events') return response({ data: { events: [] } })
    if (path === '/bands/14' && options.method === 'DELETE') {
      quartetBand = null
      blocking = blocking.filter((item) => item.bandId !== 14)
      return response({ data: { message: 'Band deleted' } })
    }
    return currentUser()
  })

  const { router, client } = renderAccount()
  client.setQueryData(bandKeys.detail(10), brassBand)
  const { dialog } = await openDialog()
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))

  const brassLink = await within(dialog).findByRole('link', { name: 'Open Midnight Brass settings' })
  const quartetLink = within(dialog).getByRole('link', { name: 'Open Velvet Quartet settings' })
  expect(brassLink).toHaveAttribute('href', '/bands/10/settings')
  expect(quartetLink).toHaveAttribute('href', '/bands/14/settings')
  expect(dialog).toHaveTextContent('Midnight Brass')
  expect(dialog).toHaveTextContent('Velvet Quartet')
  expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument()

  // Follow the first blocking band's Settings link and transfer ownership.
  await userEvent.click(brassLink)
  expect(await screen.findByRole('heading', { name: 'Transfer ownership' })).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/bands/10/settings')
  await userEvent.selectOptions(screen.getByLabelText('New band leader'), '22')
  await userEvent.click(screen.getByRole('button', { name: 'Transfer ownership' }))
  const transferDialog = await screen.findByRole('dialog', { name: /Transfer ownership/i })
  await userEvent.click(within(transferDialog).getByRole('button', { name: 'Transfer ownership' }))
  await waitFor(() => expect(router.state.location.pathname).toBe('/bands/10'))

  // Clear the remaining band obligation as well, then return to Account.
  blocking = []
  await act(async () => {
    await router.navigate('/account')
  })
  const { dialog: retryDialog } = await openDialog()
  // Password was cleared on navigation and deactivation did not auto-submit.
  expect(within(retryDialog).getByLabelText('Current password')).toHaveValue('')
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')).toHaveLength(1)

  await userEvent.type(within(retryDialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(retryDialog).getByRole('button', { name: 'Deactivate account' }))
  expect(await screen.findByText('Your account has been deactivated. All devices were signed out.')).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/login')
  expect(client.getQueryData(bandKeys.detail(10))).toBeUndefined()

  const deletes = fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')
  expect(deletes).toHaveLength(2)
  expect(JSON.parse(deletes[0][1].body)).toEqual({ expectedVersion: 1, password: 'secret' })
  expect(JSON.parse(deletes[1][1].body)).toEqual({ expectedVersion: 1, password: 'secret' })
  expect(deletes[0][1].headers.get('Idempotency-Key')).toMatch(UUID_PATTERN)
  expect(deletes[1][1].headers.get('Idempotency-Key')).toMatch(UUID_PATTERN)
  expect(deletes[1][1].headers.get('Idempotency-Key')).not.toBe(deletes[0][1].headers.get('Idempotency-Key'))
})

it('handles STALE_VERSION with explicit reload and sends the reloaded version on deliberate retry', async () => {
  let latestVersion = 1
  let staleOnce = true
  fetchMock.mockImplementation((url, options = {}) => {
    if (options.method === 'DELETE') {
      if (staleOnce) {
        staleOnce = false
        latestVersion = 2
        return Promise.resolve(failure('STALE_VERSION', 409))
      }
      return Promise.resolve(response({ data: { message: 'Account deactivated' } }))
    }
    return Promise.resolve(url.endsWith('/bands') ? bands() : currentUser({ version: latestVersion }))
  })

  renderAccount()
  const { dialog } = await openDialog()
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  await within(dialog).findByRole('button', { name: 'Reload latest' })
  expect(screen.queryByText(/deactivated/i)).not.toBeInTheDocument()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Reload latest' }))
  await userEvent.click(within(dialog).getByRole('button', { name: 'Discard changes and reload' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument()

  const { dialog: reloadedDialog } = await openDialog()
  expect(within(reloadedDialog).getByLabelText('Current password')).toHaveValue('')
  await userEvent.type(within(reloadedDialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(reloadedDialog).getByRole('button', { name: 'Deactivate account' }))
  expect(await screen.findByText('Your account has been deactivated. All devices were signed out.')).toBeInTheDocument()

  const deletes = fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')
  expect(deletes).toHaveLength(2)
  expect(JSON.parse(deletes[0][1].body)).toEqual({ expectedVersion: 1, password: 'secret' })
  expect(JSON.parse(deletes[1][1].body)).toEqual({ expectedVersion: 2, password: 'secret' })
  expect(deletes[1][1].headers.get('Idempotency-Key')).not.toBe(deletes[0][1].headers.get('Idempotency-Key'))
})

it('retains authorized context on VALIDATION_ERROR without claiming deactivation', async () => {
  renderAccount()
  const { dialog } = await openDialog()
  fetchMock.mockImplementation((url, options) => Promise.resolve(options.method === 'DELETE'
    ? failure('VALIDATION_ERROR', 400, [{ field: 'password', message: 'Password is required.' }])
    : url.endsWith('/bands') ? bands() : currentUser()))
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  const fieldError = await within(dialog).findByText('Password is required.')
  expect(fieldError).toHaveFocus()
  expect(screen.getByRole('heading', { name: 'Account' })).toBeInTheDocument()
  expect(screen.queryByText(/deactivated/i)).not.toBeInTheDocument()
})

it('prevents duplicate submission and navigation while pending', async () => {
  const { router } = renderAccount()
  const { dialog } = await openDialog()
  let release
  fetchMock.mockImplementation((url, options) => options.method === 'DELETE'
    ? new Promise((resolve) => { release = resolve })
    : Promise.resolve(url.endsWith('/bands') ? bands() : currentUser()))
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  expect(within(dialog).getByRole('button', { name: 'Deactivate account' })).toBeDisabled()
  await act(async () => {
    await router.navigate('/')
  })
  const confirmation = await screen.findByRole('dialog', { name: 'Discard your unsaved changes?' })
  expect(within(confirmation).getByText('A change is being saved. Please wait for the result before leaving.')).toBeInTheDocument()
  expect(within(confirmation).getByRole('button', { name: 'Discard changes' })).toBeDisabled()
  expect(fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')).toHaveLength(1)
  release(response({ data: { message: 'Account deactivated' } }))
  expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument()
})

it('clears private state and replaces Account with Login after confirmed deactivation', async () => {
  const { router, client } = renderAccount()
  const { dialog } = await openDialog()
  client.setQueryData(bandKeys.detail(8), { bandId: 8, members: [] })
  fetchMock.mockImplementation((url, options) => Promise.resolve(options.method === 'DELETE'
    ? response({ data: { message: 'Account deactivated' } })
    : url.endsWith('/bands') ? bands() : currentUser()))
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  expect(await screen.findByText('Your account has been deactivated. All devices were signed out.')).toBeInTheDocument()
  expect(router.state.location.pathname).toBe('/login')
  expect(router.state.historyAction).toBe('REPLACE')
  expect(client.getQueryData(bandKeys.detail(8))).toBeUndefined()
  await act(async () => {
    await router.navigate(-1)
  })
  expect(router.state.location.pathname).toBe('/login')
  expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument()
  expect(screen.queryByRole('heading', { name: 'Account' })).not.toBeInTheDocument()
})

it('keeps an uncertain deactivation password in memory and retries the original body and key', async () => {
  renderAccount()
  let { dialog } = await openDialog()
  let loseResponse = true
  fetchMock.mockImplementation((url, options) => {
    if (options.method === 'DELETE') return loseResponse ? Promise.reject(new Error('connection lost')) : Promise.resolve(response({ data: { message: 'Account deactivated' } }))
    return Promise.resolve(url.endsWith('/bands') ? bands() : currentUser())
  })
  await userEvent.type(within(dialog).getByLabelText('Current password'), ' secret ')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  await within(dialog).findByRole('button', { name: 'Retry same request' })
  expect(within(dialog).getByLabelText('Current password')).toBeDisabled()
  expect(within(dialog).getByRole('button', { name: 'Deactivate account' })).toBeDisabled()
  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  await userEvent.click(screen.getByRole('link', { name: 'Datebook' }))
  await screen.findByRole('dialog', { name: 'Recover your previous save' })
  expect(screen.getByRole('button', { name: 'Discard changes' })).toBeDisabled()
  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  ;({ dialog } = await openDialog())
  expect(within(dialog).getByLabelText('Current password')).toHaveValue(' secret ')
  loseResponse = false
  await userEvent.click(within(dialog).getByRole('button', { name: 'Retry same request' }))
  await screen.findByRole('heading', { name: 'Login' })
  const writes = fetchMock.mock.calls.filter(([, options]) => options.method === 'DELETE')
  expect(writes).toHaveLength(2)
  expect(JSON.parse(writes[0][1].body)).toEqual({ password: ' secret ', expectedVersion: 1 })
  expect(writes[1][1].body).toBe(writes[0][1].body)
  expect(writes[1][1].headers.get('Idempotency-Key')).toBe(writes[0][1].headers.get('Idempotency-Key'))
})

it('signs out without claiming deactivation if same-intent recovery finds no session', async () => {
  renderAccount()
  const { dialog } = await openDialog()
  fetchMock.mockImplementation((url, options) => Promise.resolve(options.method === 'DELETE'
    ? failure('INTERNAL_ERROR', 500) : url.endsWith('/bands') ? bands() : failure('AUTHENTICATION_REQUIRED')))
  await userEvent.type(within(dialog).getByLabelText('Current password'), 'secret')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Deactivate account' }))
  await screen.findByRole('button', { name: 'Retry same request' })
  fetchMock.mockImplementation((url) => Promise.resolve(url.endsWith('/bands') ? bands() : failure('AUTHENTICATION_REQUIRED')))
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  expect(await screen.findByRole('heading', { name: 'Login' })).toBeInTheDocument()
  expect(screen.queryByText(/deactivated/i)).not.toBeInTheDocument()
})

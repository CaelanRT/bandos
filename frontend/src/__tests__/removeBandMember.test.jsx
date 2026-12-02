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

const user = {
  user_id: 17, username: 'alex', first_name: 'Alex', last_name: 'Rivera',
  email: 'alex@example.com', plan: 'free', is_active: true, version: 1,
  email_verified_at: '2026-01-01T00:00:00.000Z', pending_email: null, created_at: 'opaque',
}
const leaderMember = { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1] }
const bandMember = { userId: 22, username: 'sam', firstName: 'Sam', lastName: 'Lee', role: 'member', instrumentIds: [2] }
const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status = 400, details, headers) => new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status, headers })
const fetchMock = vi.fn()
let band, other, removeMember, detailRead, listRead, clients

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

const deleteWrites = () => fetchMock.mock.calls.filter(([url, options]) =>
  new URL(url).pathname.includes('/bands/2/members/') && options.method === 'DELETE')

beforeEach(() => {
  clients = []
  band = {
    bandId: 2,
    name: 'Alpha',
    currentUserRole: 'leader',
    version: 3,
    isActive: true,
    createdAt: 'opaque',
    instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Bass' }],
    instrumentation: [
      { slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 },
      { slotId: 2, instrumentId: 2, label: 'Bass', position: 1 },
    ],
    defaultLineup: {
      version: 1,
      assignments: [{ slotId: 1, userId: 17 }, { slotId: 2, userId: 22 }],
      isApplicable: true,
      invalidReasons: [],
    },
    members: [leaderMember, bandMember],
  }
  other = { ...band, bandId: 3, name: 'Beta', currentUserRole: 'member', members: [leaderMember] }
  detailRead = () => json({ band })
  listRead = () => json({ bands: [band, other] })
  removeMember = (userId) => {
    band = {
      ...band,
      version: band.version + 1,
      members: band.members.filter((item) => item.userId !== userId),
      defaultLineup: {
        ...band.defaultLineup,
        isApplicable: false,
        invalidReasons: [{ code: 'MEMBER_UNAVAILABLE', slotId: 2, userId }],
      },
    }
    return json({ band })
  }
  fetchMock.mockReset().mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return listRead()
    if (path === '/bands/2') return detailRead()
    if (path === '/bands/2/members/22' && options.method === 'DELETE') return removeMember(22, options)
    if (path === '/bands/2/events') return json({ events: [] })
    if (path === '/bands/3') return json({ band: other })
    throw new Error(`Unexpected request ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', { configurable: true, value: function () { this.setAttribute('open', '') } })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', { configurable: true, value: function () { this.removeAttribute('open') } })
})

afterEach(() => {
  cleanup()
  clients.forEach((client) => client.clear())
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const [name, descriptor] of Object.entries(dialogDescriptors)) {
    if (descriptor) Object.defineProperty(HTMLDialogElement.prototype, name, descriptor)
    else delete HTMLDialogElement.prototype[name]
  }
})

it('does not offer current-owner removal and directs the leader to transfer or delete in Settings', async () => {
  mount()
  await screen.findByText('Alex Rivera')
  expect(screen.queryByRole('button', { name: 'Remove Alex Rivera' })).not.toBeInTheDocument()
  expect(screen.getByText(/transfer ownership or delete the band in/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Remove Sam Lee' })).toBeInTheDocument()
})

it('confirms removal with required lifecycle copy, sends exact versioned keyed DELETE, and refreshes band, default, event, poll, and datebook caches', async () => {
  const { client } = mount()
  const removeButton = await screen.findByRole('button', { name: 'Remove Sam Lee' })
  await userEvent.click(removeButton)

  const dialog = screen.getByRole('dialog', { name: 'Remove Sam Lee?' })
  expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus()
  expect(within(dialog).getByText(/Sam Lee \(@sam\) will lose access to Alpha\./)).toBeInTheDocument()
  expect(within(dialog).getByText(/upcoming event invitations and open rehearsal poll assignments will be removed/i)).toBeInTheDocument()
  expect(within(dialog).queryByRole('checkbox')).not.toBeInTheDocument()

  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(removeButton).toHaveFocus()
  await userEvent.click(removeButton)
  fireEvent(screen.getByRole('dialog', { name: 'Remove Sam Lee?' }), new Event('cancel', { cancelable: true }))
  expect(removeButton).toHaveFocus()
  expect(deleteWrites()).toHaveLength(0)

  client.setQueryData(eventKeys.list(2), [{ eventId: 9 }])
  client.setQueryData(pollKeys.list(2), [{ pollId: 4 }])
  client.setQueryData(pollKeys.detail(2, 4), { pollId: 4 })
  client.setQueryData(pollKeys.list(3), [{ pollId: 99 }])

  await userEvent.click(removeButton)
  const confirmDialog = screen.getByRole('dialog', { name: 'Remove Sam Lee?' })
  await userEvent.click(within(confirmDialog).getByRole('button', { name: 'Remove member' }))

  await screen.findByText('Removed Sam Lee from Alpha.')
  expect(deleteWrites()).toHaveLength(1)
  expect(JSON.parse(deleteWrites()[0][1].body)).toEqual({ expectedVersion: 3 })
  expect(deleteWrites()[0][1].headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
  expect(screen.queryByText('Sam Lee')).not.toBeInTheDocument()
  expect(client.getQueryData(bandKeys.detail(2)).defaultLineup.isApplicable).toBe(false)
  expect(client.getQueryState(eventKeys.list(2)).isInvalidated).toBe(true)
  expect(client.getQueryState(pollKeys.list(2)).isInvalidated).toBe(true)
  expect(client.getQueryState(pollKeys.detail(2, 4)).isInvalidated).toBe(true)
  expect(client.getQueryState(pollKeys.list(3)).isInvalidated).toBe(false)
})

it('leaves the roster unchanged on rejection and supports same-key retry for uncertain errors', async () => {
  removeMember = () => failure('VALIDATION_ERROR', 400, [{ field: 'userId', message: 'Cannot remove the band owner' }])
  mount()
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Sam Lee' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove member' }))
  expect(await screen.findByText('Cannot remove the band owner')).toBeInTheDocument()
  expect(screen.getByText('Sam Lee')).toBeInTheDocument()
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }))

  removeMember = () => failure('INTERNAL_ERROR', 500)
  await userEvent.click(screen.getByRole('button', { name: 'Remove Sam Lee' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove member' }))
  await screen.findByRole('button', { name: 'Retry same request' })
  expect(screen.getByText('Sam Lee')).toBeInTheDocument()
  expect(deleteWrites()).toHaveLength(2)

  removeMember = (userId) => {
    band = { ...band, version: 4, members: band.members.filter((item) => item.userId !== userId) }
    return json({ band })
  }
  await userEvent.click(screen.getByRole('button', { name: 'Retry same request' }))
  await screen.findByText('Removed Sam Lee from Alpha.')
  expect(deleteWrites()).toHaveLength(3)
  expect(deleteWrites()[2][1].body).toBe(deleteWrites()[1][1].body)
  expect(deleteWrites()[2][1].headers.get('Idempotency-Key')).toBe(deleteWrites()[1][1].headers.get('Idempotency-Key'))
})

it('evicts inaccessible data and closes the remove dialog on concurrent leadership or band loss', async () => {
  const { client } = mount()
  client.setQueryData(pollKeys.detail(2, 4), { pollId: 4, hideFromUninvited: true, canManage: true })
  removeMember = () => {
    band = { ...band, currentUserRole: 'member' }
    return failure('LEADER_REQUIRED', 403)
  }
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Sam Lee' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove member' }))

  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())
  await waitFor(() => expect(screen.queryByText('Checking your permissions…')).not.toBeInTheDocument())
  expect(client.getQueryData(bandKeys.detail(2)).currentUserRole).toBe('member')
  expect(screen.queryByRole('button', { name: 'Remove Sam Lee' })).not.toBeInTheDocument()
  expect(client.getQueryData(pollKeys.detail(2, 4))).toBeUndefined()

  detailRead = () => failure('BAND_NOT_FOUND', 404)
  listRead = () => json({ bands: [other] })
  await act(() => client.invalidateQueries({ queryKey: bandKeys.detail(2) }))
  await screen.findByText('This band is no longer available')
  expect(client.getQueryData(pollKeys.detail(2, 4))).toBeUndefined()
})

it('shows Retry permissions when permission refresh fails after LEADER_REQUIRED and restores leader controls on success', async () => {
  removeMember = () => {
    detailRead = () => failure('INTERNAL_ERROR', 503)
    return failure('LEADER_REQUIRED', 403)
  }
  mount()
  await userEvent.click(await screen.findByRole('button', { name: 'Remove Sam Lee' }))
  await userEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove member' }))

  await screen.findByRole('button', { name: 'Retry permissions' })
  expect(screen.queryByText('Checking your permissions…')).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: 'Remove Sam Lee' })).not.toBeInTheDocument()

  detailRead = () => json({ band })
  await userEvent.click(screen.getByRole('button', { name: 'Retry permissions' }))
  expect(await screen.findByRole('button', { name: 'Remove Sam Lee' })).toBeInTheDocument()
})

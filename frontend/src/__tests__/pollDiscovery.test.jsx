// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider, focusManager } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { bandKeys, cacheSavedBand, eventKeys, pollKeys, removeBandAccess } from '../features/bands/queries.js'
import { resolveLocalDateTime } from '../features/events/schedule.js'

const user = {
  user_id: 17,
  username: 'alex',
  first_name: 'Alex',
  last_name: 'Rivera',
  email: 'alex@example.com',
  plan: 'free',
  is_active: true,
  version: 1,
  email_verified_at: '2026-01-01T00:00:00.000Z',
  pending_email: null,
  created_at: '2026-01-01T00:00:00.000Z',
}

const band = (role = 'member', overrides = {}) => ({
  bandId: 2,
  name: 'The Waves',
  currentUserRole: role,
  version: 1,
  instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Drums' }],
  instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }],
  defaultLineup: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  members: [
    { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role, instrumentIds: [1] },
    { userId: 21, username: 'sam', firstName: 'Sam', lastName: 'Patel', role: role === 'leader' ? 'member' : 'leader', instrumentIds: [2] },
  ],
  ...overrides,
})

const event = (changes = {}) => {
  const base = {
    eventId: 41,
    bandId: 2,
    name: 'Thursday rehearsal',
    type: 'rehearsal',
    date: '2030-09-19',
    startTime: '19:00',
    endTime: '21:00',
    timezone: 'UTC',
    location: 'Studio B',
    description: null,
    version: 1,
    hideFromUninvited: false,
    slots: [],
    myInvitationId: null,
    canManage: false,
    canRespond: false,
    createdByUserId: 21,
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...changes,
  }
  const startsAt = changes.startsAt ?? resolveLocalDateTime(base.date, base.startTime, base.timezone).toISOString()
  const endsAt = changes.endsAt ?? resolveLocalDateTime(base.date, base.endTime, base.timezone).toISOString()
  return { ...base, startsAt, endsAt }
}

const pollSummary = (changes = {}) => ({
  pollId: 7,
  name: 'October rehearsal poll',
  state: 'open',
  hideFromUninvited: false,
  finalizedEventId: null,
  updatedAt: '2030-09-10T12:00:00.000Z',
  ...changes,
})

const pollDetail = (changes = {}) => ({
  ...pollSummary(changes),
  bandId: 2,
  version: 2,
  location: 'Studio A',
  description: 'Pick nights that work for the full quartet.',
  timezone: 'UTC',
  slots: [
    {
      slotId: 101,
      templateSlotId: 1,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Lead Guitar',
      position: 0,
      musician: { userId: 21, username: 'sam', firstName: 'Sam', lastName: 'Patel' },
    },
    {
      slotId: 102,
      templateSlotId: null,
      instrumentId: 2,
      instrumentName: 'Drums',
      label: 'Drums',
      position: 1,
      musician: null,
    },
  ],
  options: [
    {
      optionId: 501,
      revision: 1,
      date: '2030-10-03',
      startTime: '18:00',
      endTime: '20:00',
      startsAt: '2030-10-03T18:00:00.000Z',
      endsAt: '2030-10-03T20:00:00.000Z',
    },
  ],
  responses: [
    {
      userId: 21,
      voteVersion: 1,
      needsResponse: false,
      answers: [{ optionId: 501, optionRevision: 1, answer: 'yes' }],
    },
  ],
  createdAt: '2030-09-01T12:00:00.000Z',
  canManage: false,
  canVote: false,
  ...changes,
})

const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status, message = 'Failed') => new Response(JSON.stringify({ error: { code, message } }), { status })

const fetchMock = vi.fn()
let clients, role, sessionMode, events, polls, pollDetails, eventResponse, pollListResponse, pollDetailResponses

function mount(initialEntry = '/bands/2') {
  const client = createBandosQueryClient()
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } })
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: [initialEntry] })
  render(
    <QueryClientProvider client={client}>
      <SessionBoundary>
        <RouterProvider router={router} />
      </SessionBoundary>
    </QueryClientProvider>,
  )
  return { client, router }
}

beforeEach(() => {
  clients = []
  role = 'member'
  sessionMode = 'authenticated'
  events = []
  polls = []
  pollDetails = new Map()
  eventResponse = null
  pollListResponse = null
  pollDetailResponses = new Map()
  fetchMock.mockReset().mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    if (path === '/users/me') {
      if (sessionMode === 'signedOut') return failure('AUTHENTICATION_REQUIRED', 401)
      if (sessionMode === 'restricted') {
        return json({ user: { ...user, email_verified_at: null }, session: { ...sessionFixture, access: 'verification_required' } })
      }
      return json({ user, session: sessionFixture })
    }
    if (path === '/auth/login' && options.method === 'POST') {
      sessionMode = 'authenticated'
      return json({ user, session: sessionFixture })
    }
    if (path === '/bands') return json({ bands: [band(role)] })
    if (path === '/bands/2') return json({ band: band(role) })
    if (path === '/bands/2/events') {
      const response = eventResponse ?? events
      return response instanceof Response ? response.clone() : json({ events: response })
    }
    if (path === '/bands/2/polls') {
      const response = pollListResponse ?? polls
      return response instanceof Response ? response.clone() : json({ polls: response })
    }
    const pollMatch = path.match(/^\/bands\/2\/polls\/(\d+)$/)
    if (pollMatch) {
      const id = Number(pollMatch[1])
      const override = pollDetailResponses.get(id)
      if (override) return override instanceof Response ? override.clone() : json({ poll: override })
      if (pollDetails.has(id)) return json({ poll: pollDetails.get(id) })
      return failure('POLL_NOT_FOUND', 404, 'Poll not found')
    }
    throw new Error(`Unexpected request ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  clients.forEach((client) => client.clear())
  focusManager.setFocused(undefined)
  vi.unstubAllGlobals()
})

describe('FE-V2-18 poll routes, queries, and schedule discovery', () => {
  it('discovers Open and Closed polls in a distinct schedule section using summary responses without fake dates', async () => {
    role = 'leader'
    polls = [
      pollSummary({ pollId: 7, name: 'October rehearsal poll', state: 'open' }),
      pollSummary({ pollId: 8, name: 'September rehearsal poll', state: 'finalized', finalizedEventId: 41 }),
      pollSummary({ pollId: 9, name: 'Cancelled jam poll', state: 'cancelled', finalizedEventId: null }),
    ]
    events = [event({ eventId: 41, name: 'Thursday rehearsal' })]

    mount('/bands/2')

    const pollsHeading = await screen.findByRole('heading', { name: 'Rehearsal polls' })
    const pollsSection = pollsHeading.closest('section')
    expect(within(pollsSection).getByRole('link', { name: 'Create poll' })).toHaveAttribute('href', '/bands/2/polls/new')

    const openList = within(pollsSection).getByRole('list', { name: 'Open rehearsal polls' })
    const openLink = within(openList).getByRole('link', { name: /October rehearsal poll/ })
    expect(openLink).toHaveAttribute('href', '/bands/2/polls/7')
    expect(openLink).toHaveTextContent('Open')
    expect(openLink).not.toHaveTextContent('2030')

    const closedList = within(pollsSection).getByRole('list', { name: 'Closed rehearsal polls' })
    expect(within(closedList).getByRole('link', { name: /September rehearsal poll/ })).toHaveAttribute('href', '/bands/2/polls/8')
    expect(within(closedList).getByRole('link', { name: /September rehearsal poll/ })).toHaveTextContent('Finalized')
    expect(within(closedList).getByRole('link', { name: 'View finalized rehearsal' })).toHaveAttribute('href', '/bands/2/events/41')
    expect(within(closedList).getByRole('link', { name: /Cancelled jam poll/ })).toHaveAttribute('href', '/bands/2/polls/9')
    expect(within(closedList).getByRole('link', { name: /Cancelled jam poll/ })).toHaveTextContent('Cancelled')
  })

  it('keeps successful event schedule visible when the poll list fails, and vice versa', async () => {
    events = [event({ eventId: 41, name: 'Thursday rehearsal' })]
    pollListResponse = failure('INTERNAL_ERROR', 503)

    mount('/bands/2')

    expect(await screen.findByRole('link', { name: /Thursday rehearsal/ })).toBeInTheDocument()
    expect(await screen.findByText('We couldn’t load rehearsal polls.')).toBeInTheDocument()

    pollListResponse = [pollSummary({ pollId: 7, name: 'Recovered poll', state: 'open' })]
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('link', { name: /Recovered poll/ })).toBeInTheDocument()

    eventResponse = failure('INTERNAL_ERROR', 503)
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
    expect(await screen.findByText('We couldn’t update this schedule.')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Recovered poll/ })).toBeInTheDocument()
  })

  it('lets authorized non-invited members view visible polls read-only and blocks leader routes', async () => {
    role = 'member'
    pollDetails.set(7, pollDetail({ pollId: 7, canManage: false, canVote: false }))

    const { router } = mount('/bands/2/polls/7')

    expect(await screen.findByRole('heading', { name: 'October rehearsal poll' })).toBeInTheDocument()
    expect(screen.getByText('Studio A')).toBeInTheDocument()
    expect(screen.getByText(/Sam Patel/)).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit poll' })).not.toBeInTheDocument()
    expect(screen.getByRole('navigation', { name: 'Primary' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Account/i })).toBeInTheDocument()

    await act(async () => { await router.navigate('/bands/2/polls/7/edit') })
    expect(router.state.location.pathname).toBe('/bands/2/polls/7')
    expect(await screen.findByText('Only band leaders can edit rehearsal polls.')).toBeInTheDocument()

    await act(async () => { await router.navigate('/bands/2/polls/new') })
    expect(router.state.location.pathname).toBe('/bands/2')
    expect(await screen.findByText('Only band leaders can create rehearsal polls.')).toBeInTheDocument()
  })

  it('shows open-poll edit navigation for leaders and keeps closed polls reachable without edit controls', async () => {
    role = 'leader'
    pollDetails.set(7, pollDetail({ pollId: 7, state: 'open', canManage: true }))
    pollDetails.set(8, pollDetail({ pollId: 8, name: 'Finalized poll', state: 'finalized', finalizedEventId: 41, canManage: true }))

    const { router } = mount('/bands/2/polls/7')

    expect(await screen.findByRole('heading', { name: 'October rehearsal poll' })).toBeInTheDocument()
    const editLink = screen.getByRole('link', { name: 'Edit poll' })
    expect(editLink).toHaveAttribute('href', '/bands/2/polls/7/edit')
    await userEvent.click(editLink)
    expect(await screen.findByRole('heading', { name: 'Edit rehearsal poll' })).toBeInTheDocument()

    await act(async () => { await router.navigate('/bands/2/polls/8') })
    expect(await screen.findByRole('heading', { name: 'Finalized poll' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit poll' })).not.toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View finalized rehearsal' })).toHaveAttribute('href', '/bands/2/events/41')

    await act(async () => { await router.navigate('/bands/2/polls/8/edit') })
    expect(router.state.location.pathname).toBe('/bands/2/polls/8')
    expect(await screen.findByText('This poll is closed and can no longer be edited.')).toBeInTheDocument()
  })

  it('rejects malformed and cross-band poll IDs with non-leaking recovery', async () => {
    const { router } = mount('/bands/2/polls/01')
    expect(await screen.findByRole('heading', { name: 'This poll is no longer available.' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Back to Schedule' })).toHaveAttribute('href', '/bands/2')
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.includes('/polls/'))).toHaveLength(0)

    await act(async () => { await router.navigate('/bands/2/polls/9007199254740992/edit') })
    expect(await screen.findByRole('heading', { name: 'This poll is no longer available.' })).toBeInTheDocument()

    pollDetailResponses.set(99, pollDetail({ pollId: 99, bandId: 5 }))
    await act(async () => { await router.navigate('/bands/2/polls/99') })
    expect(await screen.findByRole('heading', { name: 'This poll is no longer available.' })).toBeInTheDocument()
  })

  it('preserves safe poll deep links across login and restricted verification guards', async () => {
    sessionMode = 'signedOut'
    pollDetails.set(7, pollDetail({ pollId: 7 }))

    const { router } = mount('/bands/2/polls/7?token=secret&view=grid#answers')
    expect(await screen.findByRole('button', { name: 'Log in' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.state?.destination).toBe('/bands/2/polls/7?view=grid#answers')

    await userEvent.type(screen.getByRole('textbox', { name: 'Email' }), 'alex@example.com')
    await userEvent.type(screen.getByLabelText('Password'), 'secret123')
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }))

    expect(await screen.findByRole('heading', { name: 'October rehearsal poll' })).toBeInTheDocument()
    expect(router.state.location.pathname).toBe('/bands/2/polls/7')
    expect(router.state.location.search).toBe('?view=grid')
    expect(router.state.location.hash).toBe('#answers')

    cleanup()
    sessionMode = 'restricted'
    const restricted = mount('/bands/2/polls/7?token=secret')
    await waitFor(() => expect(restricted.router.state.location.pathname).toBe('/verify-email'))
    expect(restricted.router.state.location.state?.destination).toBe('/bands/2/polls/7')
  })

  it('classifies explicit navigation and Refresh as user activity while keeping focus refetches passive', async () => {
    pollDetails.set(7, pollDetail({ pollId: 7 }))
    mount('/bands/2/polls/7')
    expect(await screen.findByRole('heading', { name: 'October rehearsal poll' })).toBeInTheDocument()

    const pollCalls = () => fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/bands/2/polls/7'))
    expect(pollCalls()).toHaveLength(1)
    expect(new Headers(pollCalls()[0][1]?.headers).get('X-bandos-activity')).toBe('user')

    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
    await waitFor(() => expect(pollCalls()).toHaveLength(2))
    expect(new Headers(pollCalls()[1][1]?.headers).get('X-bandos-activity')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(pollCalls()).toHaveLength(3))
    expect(new Headers(pollCalls()[2][1]?.headers).get('X-bandos-activity')).toBe('user')
  })

  it('evicts hidden poll detail without losing band access and prunes omitted polls', async () => {
    role = 'leader'
    polls = [pollSummary({ pollId: 7, name: 'Secret poll', hideFromUninvited: true })]
    pollDetails.set(7, pollDetail({ pollId: 7, name: 'Secret poll', hideFromUninvited: true, canManage: true }))

    const { client, router } = mount('/bands/2/polls/7')
    expect(await screen.findByRole('heading', { name: 'Secret poll' })).toBeInTheDocument()

    // Poll-only removal / hidden access clears only that poll without evicting band membership
    pollDetailResponses.set(7, failure('POLL_NOT_FOUND', 404))
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByRole('heading', { name: 'This poll is no longer available.' })).toBeInTheDocument()
    expect(client.getQueryData(pollKeys.detail(2, 7))).toBeNull()
    expect(client.getQueryData(bandKeys.detail(2))).not.toBeNull()

    // Authoritative poll list omits hidden poll -> prunes stale detail cache
    client.setQueryData(pollKeys.detail(2, 12), pollDetail({ pollId: 12, name: 'Stale hidden poll', hideFromUninvited: true }))
    polls = []
    await act(async () => { await router.navigate('/bands/2') })
    await screen.findByText('No open rehearsal polls.')
    expect(client.getQueryData(pollKeys.detail(2, 12))).toBeUndefined()
  })

  it('evicts all band content when only the poll-list request loses band access', async () => {
    role = 'leader'
    polls = [pollSummary({ pollId: 7, name: 'Open poll' })]
    events = [event({ eventId: 41, name: 'Thursday rehearsal' })]

    const { client } = mount('/bands/2')
    await screen.findByRole('link', { name: /Open poll/ })

    pollListResponse = failure('BAND_NOT_FOUND', 404)
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
    expect(await screen.findByRole('heading', { name: 'This band is no longer available' })).toBeInTheDocument()
    expect(client.getQueryData(pollKeys.list(2))).toBeUndefined()
    expect(client.getQueryData(eventKeys.list(2))).toBeUndefined()
    expect(client.getQueryData(bandKeys.detail(2))).toBeNull()
  })

  it('clears and invalidates poll caches through ticket-16 lifecycle helpers', async () => {
    const client = createBandosQueryClient()
    clients.push(client)
    client.setQueryData(bandKeys.detail(2), band('leader'))
    client.setQueryData(pollKeys.list(2), [pollSummary({ pollId: 15, hideFromUninvited: true }), pollSummary({ pollId: 16 })])
    client.setQueryData(pollKeys.detail(2, 15), pollDetail({ pollId: 15, hideFromUninvited: true, canManage: true }))
    client.setQueryData(pollKeys.detail(2, 16), pollDetail({ pollId: 16, hideFromUninvited: false, canManage: true }))

    const controller = new AbortController()
    await cacheSavedBand(client, band('member'), controller.signal)
    expect(client.getQueryData(pollKeys.list(2))).toEqual([])
    expect(client.getQueryData(pollKeys.detail(2, 15))).toBeNull()
    expect(client.getQueryData(pollKeys.detail(2, 16))?.canManage).toBe(false)

    await removeBandAccess(client, 2, controller.signal)
    expect(client.getQueryData(pollKeys.list(2))).toBeUndefined()
    expect(client.getQueryData(pollKeys.detail(2, 16))).toBeUndefined()
    expect(client.getQueryData(bandKeys.detail(2))).toBeNull()
  })
})

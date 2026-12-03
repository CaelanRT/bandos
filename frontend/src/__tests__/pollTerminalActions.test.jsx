// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider, focusManager } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { eventKeys, pollKeys } from '../features/bands/queries.js'

const leaderUser = {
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

const makeBand = (role = 'leader') => ({
  bandId: 2,
  name: 'The Waves',
  currentUserRole: role,
  version: 1,
  instruments: [
    { instrumentId: 1, name: 'Guitar' },
    { instrumentId: 2, name: 'Drums' },
  ],
  instrumentation: [
    { slotId: 1, instrumentId: 2, label: 'Drums', position: 0 },
    { slotId: 2, instrumentId: 1, label: 'Guitar', position: 1 },
  ],
  defaultLineup: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  members: [
    { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role, instrumentIds: [1] },
    { userId: 21, username: 'zara', firstName: 'Zara', lastName: 'Cole', role: role === 'leader' ? 'member' : 'leader', instrumentIds: [2] },
  ],
})

const option1 = (overrides = {}) => ({
  optionId: 501,
  revision: 2,
  date: '2030-10-03',
  startTime: '18:00',
  endTime: '20:00',
  startsAt: '2030-10-03T22:00:00.000Z',
  endsAt: '2030-10-04T00:00:00.000Z',
  ...overrides,
})

const option2 = (overrides = {}) => ({
  optionId: 502,
  revision: 3,
  date: '2030-10-05',
  startTime: '14:00',
  endTime: '16:30',
  startsAt: '2030-10-05T18:00:00.000Z',
  endsAt: '2030-10-05T20:30:00.000Z',
  ...overrides,
})

const makePoll = (overrides = {}) => ({
  pollId: 7,
  bandId: 2,
  version: 4,
  name: 'October rehearsal poll',
  location: 'Studio A',
  description: 'Choose a rehearsal time.',
  timezone: 'America/New_York',
  hideFromUninvited: false,
  state: 'open',
  finalizedEventId: null,
  slots: [
    {
      slotId: 101,
      templateSlotId: 1,
      instrumentId: 2,
      instrumentName: 'Drums',
      label: 'Drums',
      position: 0,
      musician: { userId: 21, username: 'zara', firstName: 'Zara', lastName: 'Cole' },
    },
    {
      slotId: 102,
      templateSlotId: 2,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Lead Guitar',
      position: 1,
      musician: { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera' },
    },
    {
      slotId: 103,
      templateSlotId: null,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Rhythm Guitar',
      position: 2,
      musician: null,
    },
  ],
  options: [option1(), option2()],
  responses: [
    {
      userId: 21,
      voteVersion: 1,
      needsResponse: false,
      answers: [
        { optionId: 501, optionRevision: 2, answer: 'yes' },
        { optionId: 502, optionRevision: 3, answer: 'no' },
      ],
    },
    {
      userId: 17,
      voteVersion: 0,
      needsResponse: true,
      answers: [],
    },
  ],
  createdAt: '2030-09-01T12:00:00.000Z',
  updatedAt: '2030-09-10T12:00:00.000Z',
  canManage: true,
  canVote: true,
  ...overrides,
})

const makeFinalizedEvent = (poll, chosenOption, overrides = {}) => ({
  eventId: 88,
  bandId: poll.bandId,
  version: 1,
  name: poll.name,
  type: 'rehearsal',
  date: chosenOption.date,
  startTime: chosenOption.startTime,
  endTime: chosenOption.endTime,
  startsAt: chosenOption.startsAt,
  endsAt: chosenOption.endsAt,
  timezone: poll.timezone,
  location: poll.location,
  description: poll.description,
  hideFromUninvited: poll.hideFromUninvited,
  createdByUserId: 17,
  isActive: true,
  createdAt: '2030-09-12T12:00:00.000Z',
  updatedAt: '2030-09-12T12:00:00.000Z',
  canManage: true,
  canRespond: true,
  myInvitationId: 902,
  slots: [
    {
      slotId: 801,
      templateSlotId: 1,
      instrumentId: 2,
      instrumentName: 'Drums',
      label: 'Drums',
      position: 0,
      invitation: {
        invitationId: 901,
        userId: 21,
        username: 'zara',
        firstName: 'Zara',
        lastName: 'Cole',
        status: 'pending',
        respondedAt: null,
        declineReason: null,
      },
    },
    {
      slotId: 802,
      templateSlotId: 2,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Lead Guitar',
      position: 1,
      invitation: {
        invitationId: 902,
        userId: 17,
        username: 'alex',
        firstName: 'Alex',
        lastName: 'Rivera',
        status: 'pending',
        respondedAt: null,
        declineReason: null,
      },
    },
    {
      slotId: 803,
      templateSlotId: null,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Rhythm Guitar',
      position: 2,
      invitation: null,
    },
  ],
  ...overrides,
})

const toSummary = (poll) => ({
  pollId: poll.pollId,
  name: poll.name,
  state: poll.state,
  hideFromUninvited: poll.hideFromUninvited,
  finalizedEventId: poll.finalizedEventId,
  updatedAt: poll.updatedAt,
})

const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status, message = 'Failed', details) =>
  new Response(JSON.stringify({ error: { code, message, ...(details ? { details } : {}) } }), { status })

const fetchMock = vi.fn()
let clients, role, currentPoll, currentEvents, finalizeHandler, cancelHandler, respondHandler

function mount(initialEntry = '/bands/2/polls/7') {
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
  role = 'leader'
  currentPoll = makePoll()
  currentEvents = []
  finalizeHandler = null
  cancelHandler = null
  respondHandler = null
  vi.stubEnv('VITE_API_ORIGIN', 'http://localhost:3000')
  HTMLDialogElement.prototype.showModal = vi.fn(function showModal() { this.open = true })
  HTMLDialogElement.prototype.close = vi.fn(function close() { this.open = false })
  focusManager.setFocused(true)
  fetchMock.mockReset()
  fetchMock.mockImplementation((input, init) => {
    const url = new URL(input)
    const method = init?.method ?? 'GET'
    const band = makeBand(role)
    if (url.pathname === '/api/v1/users/me' && method === 'GET') {
      return Promise.resolve(json({ user: leaderUser, session: sessionFixture }))
    }
    if (url.pathname === '/api/v1/bands' && method === 'GET') {
      return Promise.resolve(json({
        bands: [{ bandId: band.bandId, name: band.name, currentUserRole: band.currentUserRole, version: band.version, isActive: true, createdAt: band.createdAt }],
      }))
    }
    if (url.pathname === '/api/v1/bands/2' && method === 'GET') {
      return Promise.resolve(json({ band }))
    }
    if (url.pathname === '/api/v1/bands/2/events' && method === 'GET') {
      return Promise.resolve(json({ events: currentEvents }))
    }
    if (url.pathname === '/api/v1/bands/2/events/88' && method === 'GET') {
      const event = currentEvents.find((item) => item.eventId === 88)
      return Promise.resolve(event ? json({ event }) : failure('EVENT_NOT_FOUND', 404, 'Event not found'))
    }
    if (url.pathname === '/api/v1/bands/2/events/88/invitations/902/response' && method === 'PUT') {
      return respondHandler(init)
    }
    if (url.pathname === '/api/v1/bands/2/polls' && method === 'GET') {
      return Promise.resolve(json({ polls: [toSummary(currentPoll)] }))
    }
    if (url.pathname === '/api/v1/bands/2/polls/7' && method === 'GET') {
      return Promise.resolve(json({ poll: currentPoll }))
    }
    if (url.pathname === '/api/v1/bands/2/polls/7/finalize' && method === 'POST') {
      return finalizeHandler(init)
    }
    if (url.pathname === '/api/v1/bands/2/polls/7/cancel' && method === 'POST') {
      return cancelHandler(init)
    }
    return Promise.resolve(failure('NOT_FOUND', 404))
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  clients.forEach((client) => client.clear())
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
})

describe('FE-V2-21 poll finalization and cancellation', () => {
  it('finalizes a future option despite No/unanswered votes, sends exact version/revision/key, updates caches/datebook, and supports independent Pending acceptance', async () => {
    const user = userEvent.setup()
    let finalizedRequest = null
    finalizeHandler = (init) => {
      const body = JSON.parse(init.body)
      finalizedRequest = { body, key: new Headers(init.headers).get('Idempotency-Key') }
      const chosen = currentPoll.options.find((option) => option.optionId === body.optionId)
      const event = makeFinalizedEvent(currentPoll, chosen)
      currentPoll = {
        ...currentPoll,
        version: currentPoll.version + 1,
        state: 'finalized',
        finalizedEventId: event.eventId,
        canVote: false,
      }
      currentEvents = [event]
      return Promise.resolve(json({ poll: currentPoll, event }))
    }
    respondHandler = (init) => {
      const body = JSON.parse(init.body)
      const updated = {
        ...currentEvents[0],
        version: currentEvents[0].version + 1,
        slots: currentEvents[0].slots.map((slot) => slot.invitation?.invitationId === 902
          ? { ...slot, invitation: { ...slot.invitation, status: body.status, respondedAt: '2030-09-12T12:05:00.000Z' } }
          : slot),
      }
      currentEvents = [updated]
      return Promise.resolve(json({ event: updated }))
    }

    const { client, router } = mount('/bands/2/polls/7')

    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })
    // Option 2 has 0 Yes, 1 No (Zara), 1 Unanswered (Alex) — still finalizable!
    const finalizeOption2 = screen.getByRole('button', { name: /Finalize 5 October 2030, 2:00 PM – 4:30 PM \(America\/New_York\)/i })
    expect(finalizeOption2).toBeEnabled()
    expect(screen.getByText(/0 Yes, 1 No, 1 Unanswered/)).toBeInTheDocument()

    await user.click(finalizeOption2)

    const dialog = screen.getByRole('dialog', { name: 'Finalize rehearsal poll?' })
    expect(dialog).toHaveTextContent(/5 October 2030, 2:00 PM – 4:30 PM \(America\/New_York\)/)
    expect(dialog).toHaveTextContent(/fresh Pending rehearsal invitation/i)
    expect(dialog).toHaveTextContent(/separately accept or decline/i)

    await user.click(within(dialog).getByRole('button', { name: 'Confirm finalization' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/bands/2/events/88'))
    expect(finalizedRequest.body).toEqual({
      expectedVersion: 4,
      optionId: 502,
      optionRevision: 3,
    })
    expect(finalizedRequest.key).toMatch(/^[0-9a-f-]{36}$/i)

    // No direct POST /events synthesis occurred
    expect(fetchMock.mock.calls.some(([u, init]) =>
      new URL(u).pathname === '/api/v1/bands/2/events' && (init?.method ?? 'GET') === 'POST')).toBe(false)

    // Both authoritative results cached
    expect(client.getQueryData(pollKeys.detail(2, 7))?.state).toBe('finalized')
    expect(client.getQueryData(eventKeys.detail(2, 88))?.eventId).toBe(88)

    // Resulting rehearsal shows Pending states for both invited musicians and independent response controls
    expect(await screen.findByText(/Rehearsal created from poll and invitations queued/i)).toBeInTheDocument()
    const lineup = screen.getByRole('region', { name: 'Lineup' })
    expect(within(lineup).getAllByText('Pending')).toHaveLength(2)

    await user.click(screen.getByRole('radio', { name: 'Accept' }))
    await user.click(screen.getByRole('button', { name: 'Save response' }))
    await waitFor(() => expect(within(lineup).getByText('Accepted')).toBeInTheDocument())

    // Navigate to personal datebook and verify the finalized rehearsal appears
    await router.navigate('/')
    expect(await screen.findByRole('link', { name: /October rehearsal poll/i })).toBeInTheDocument()
  })

  it('disables finalization for zero invitees or all elapsed options with recovery links while keeping the poll open', async () => {
    // 1. Zero current invitees
    currentPoll = makePoll({
      slots: [
        { slotId: 101, templateSlotId: 1, instrumentId: 2, instrumentName: 'Drums', label: 'Drums', position: 0, musician: null },
      ],
      responses: [],
      canVote: false,
    })

    const { unmount } = (() => {
      mount('/bands/2/polls/7')
      return { unmount: cleanup }
    })()

    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })
    for (const button of screen.getAllByRole('button', { name: /^Finalize / })) {
      expect(button).toBeDisabled()
    }
    expect(screen.getByRole('button', { name: 'Cancel poll' })).toBeEnabled()
    expect(screen.getByText(/Finalization is disabled because no musicians are currently invited/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Add musicians in Edit poll/i })).toHaveAttribute('href', '/bands/2/polls/7/edit')
    expect(screen.getAllByText('Open').length).toBeGreaterThan(0)
    unmount()

    // 2. All options elapsed
    currentPoll = makePoll({
      options: [
        option1({ date: '2020-01-01', startsAt: '2020-01-01T18:00:00.000Z', endsAt: '2020-01-01T20:00:00.000Z' }),
      ],
      responses: [
        { userId: 21, voteVersion: 1, needsResponse: false, answers: [{ optionId: 501, optionRevision: 2, answer: 'yes' }] },
        { userId: 17, voteVersion: 0, needsResponse: true, answers: [] },
      ],
    })

    mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })
    expect(screen.getByRole('button', { name: /^Finalize / })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Cancel poll' })).toBeEnabled()
    expect(screen.getByText(/Elapsed time alone never closes a poll/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Add future option in Edit poll/i })).toHaveAttribute('href', '/bands/2/polls/7/edit')
  })

  it('shows returned eligibility field errors with Members and Edit poll repair links, and refreshes empty lineup on concurrent removal', async () => {
    const user = userEvent.setup()
    let callCount = 0
    finalizeHandler = () => {
      callCount += 1
      if (callCount === 1) {
        return Promise.resolve(failure('VALIDATION_ERROR', 400, 'Invalid request body', [
          { field: 'slots.0.userId', message: 'Musician is not eligible for this instrument' },
        ]))
      }
      // Second call simulates concurrent removal leaving zero invited musicians
      currentPoll = makePoll({
        version: 5,
        slots: currentPoll.slots.map((slot) => ({ ...slot, musician: null })),
        responses: [],
        canVote: false,
      })
      return Promise.resolve(failure('VALIDATION_ERROR', 400, 'Invalid request body', [
        { field: 'slots', message: 'Select at least one musician' },
      ]))
    }

    const { router } = mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })

    // 1. Eligibility failure
    await user.click(screen.getByRole('button', { name: /Finalize 3 October 2030/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm finalization' }))

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent(/No rehearsal was created/i)
    expect(alert).toHaveTextContent(/Drums \(Zara Cole \(@zara\)\): Musician is not eligible for this instrument/)
    expect(within(alert).getByRole('link', { name: 'Manage band members' })).toHaveAttribute('href', '/bands/2/members')
    expect(within(alert).getByRole('link', { name: 'Edit poll lineup' })).toHaveAttribute('href', '/bands/2/polls/7/edit')
    expect(router.state.location.pathname).toBe('/bands/2/polls/7')

    // 2. Concurrent removal leaving empty lineup refreshes poll to empty recovery
    await user.click(screen.getByRole('button', { name: /Finalize 3 October 2030/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm finalization' }))

    await waitFor(() => {
      expect(screen.getByText(/Finalization is disabled because no musicians are currently invited/i)).toBeInTheDocument()
    })
    for (const button of screen.getAllByRole('button', { name: /^Finalize / })) {
      expect(button).toBeDisabled()
    }
    expect(router.state.location.pathname).toBe('/bands/2/polls/7')
  })

  it('retries uncertain finalization with the exact same Idempotency-Key and body into the existing rehearsal', async () => {
    const user = userEvent.setup()
    const keys = []
    const bodies = []
    finalizeHandler = (init) => {
      keys.push(new Headers(init.headers).get('Idempotency-Key'))
      bodies.push(JSON.parse(init.body))
      if (keys.length === 1) {
        return Promise.reject(new TypeError('Network dropped'))
      }
      const event = makeFinalizedEvent(currentPoll, currentPoll.options[0])
      currentPoll = { ...currentPoll, version: 5, state: 'finalized', finalizedEventId: event.eventId, canVote: false }
      currentEvents = [event]
      return Promise.resolve(json({ poll: currentPoll, event }))
    }

    const { router } = mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })

    await user.click(screen.getByRole('button', { name: /Finalize 3 October 2030/i }))
    const dialog = screen.getByRole('dialog', { name: 'Finalize rehearsal poll?' })
    await user.click(within(dialog).getByRole('button', { name: 'Confirm finalization' }))

    const retryButton = await within(dialog).findByRole('button', { name: 'Retry same request' })
    expect(within(dialog).getByRole('button', { name: 'Keep open' })).toBeDisabled()

    await user.click(retryButton)
    await waitFor(() => expect(router.state.location.pathname).toBe('/bands/2/events/88'))

    expect(keys).toHaveLength(2)
    expect(keys[0]).toBe(keys[1])
    expect(bodies[0]).toEqual(bodies[1])
    expect(bodies[0]).toEqual({ expectedVersion: 4, optionId: 501, optionRevision: 2 })
  })

  it('recovers from POLL_CLOSED by refreshing into read-only finalized snapshot with rehearsal link and no reopen control', async () => {
    const user = userEvent.setup()
    finalizeHandler = () => {
      currentPoll = makePoll({
        version: 5,
        state: 'finalized',
        finalizedEventId: 88,
        canVote: false,
      })
      return Promise.resolve(failure('POLL_CLOSED', 409, 'Poll is closed'))
    }

    mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })

    await user.click(screen.getByRole('button', { name: /Finalize 3 October 2030/i }))
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Confirm finalization' }))

    expect(await screen.findByText(/This poll is already closed\. No new rehearsal was created\./i)).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'View finalized rehearsal' })).toHaveAttribute('href', '/bands/2/events/88')
    expect(screen.getByText(/cannot be reopened/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Finalize or cancel poll' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit poll' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /reopen/i })).not.toBeInTheDocument()
    // Closing answers remain visible and read-only
    expect(screen.getByText('This poll is finalized. Saved closing answers are read-only.')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save availability' })).not.toBeInTheDocument()
  })

  it('cancels a poll with precise current-invitee confirmation, keyed POST, read-only closed state, and refreshed Closed schedule grouping', async () => {
    const user = userEvent.setup()
    let cancelRequest = null
    cancelHandler = (init) => {
      cancelRequest = {
        body: JSON.parse(init.body),
        key: new Headers(init.headers).get('Idempotency-Key'),
      }
      currentPoll = {
        ...currentPoll,
        version: currentPoll.version + 1,
        state: 'cancelled',
        finalizedEventId: null,
        canVote: false,
      }
      return Promise.resolve(json({ poll: currentPoll }))
    }

    const { router } = mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })

    await user.click(screen.getByRole('button', { name: 'Cancel poll' }))
    const dialog = screen.getByRole('dialog', { name: 'Cancel October rehearsal poll?' })
    expect(dialog).toHaveTextContent(/permanently closes the poll/i)
    expect(dialog).toHaveTextContent(/Currently invited musicians will be sent a cancellation email according to their notification preferences/i)
    expect(dialog).not.toHaveTextContent(/former/i)

    await user.click(within(dialog).getByRole('button', { name: 'Confirm cancellation' }))

    expect(await screen.findByText('Rehearsal poll cancelled.')).toBeInTheDocument()
    expect(cancelRequest.body).toEqual({ expectedVersion: 4 })
    expect(cancelRequest.key).toMatch(/^[0-9a-f-]{36}$/i)

    // Permanently read-only with no edit/finalize/cancel/reopen controls
    expect(screen.getByText(/This poll was cancelled and is permanently read-only/i)).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Finalize or cancel poll' })).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Edit poll' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save availability' })).not.toBeInTheDocument()

    // Band schedule reflects Closed grouping
    await router.navigate('/bands/2')
    const openSection = await screen.findByRole('region', { name: 'Open' })
    const closedSection = screen.getByRole('region', { name: 'Closed' })
    expect(within(openSection).getByText('No open rehearsal polls.')).toBeInTheDocument()
    expect(within(closedSection).getByRole('link', { name: /October rehearsal poll/i })).toBeInTheDocument()
  })

  it('hides finalize and cancel controls from ordinary members', async () => {
    role = 'member'
    currentPoll = makePoll({ canManage: false, canVote: true })

    mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Availability' })
    expect(screen.queryByRole('heading', { name: 'Finalize or cancel poll' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /^Finalize / })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Cancel poll' })).not.toBeInTheDocument()
  })

  it('requires explicit reload on STALE_VERSION during finalization without auto-retrying', async () => {
    const user = userEvent.setup()
    let finalizeCalls = 0
    finalizeHandler = () => {
      finalizeCalls += 1
      currentPoll = makePoll({ version: 5, name: 'Updated October rehearsal poll' })
      return Promise.resolve(failure('STALE_VERSION', 409, 'Version mismatch'))
    }

    mount('/bands/2/polls/7')
    await screen.findByRole('heading', { name: 'Finalize or cancel poll' })

    await user.click(screen.getByRole('button', { name: /Finalize 3 October 2030/i }))
    const dialog = screen.getByRole('dialog', { name: 'Finalize rehearsal poll?' })
    await user.click(within(dialog).getByRole('button', { name: 'Confirm finalization' }))

    await within(dialog).findByRole('button', { name: 'Reload latest' })
    expect(finalizeCalls).toBe(1)

    await user.click(within(dialog).getByRole('button', { name: 'Reload latest' }))
    await user.click(within(dialog).getByRole('button', { name: 'Discard changes and reload' }))

    expect(await screen.findByRole('heading', { name: 'Updated October rehearsal poll' })).toBeInTheDocument()
    expect(finalizeCalls).toBe(1)
  })
})

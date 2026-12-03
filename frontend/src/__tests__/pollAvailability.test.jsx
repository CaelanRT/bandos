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
import { pollKeys } from '../features/bands/queries.js'

const alexUser = {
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

const makeBand = (role = 'member') => ({
  bandId: 2,
  name: 'The Waves',
  currentUserRole: role,
  version: 1,
  instruments: [{ instrumentId: 1, name: 'Guitar' }, { instrumentId: 2, name: 'Drums' }, { instrumentId: 3, name: 'Bass' }],
  instrumentation: [{ slotId: 1, instrumentId: 1, label: 'Guitar', position: 0 }],
  defaultLineup: null,
  isActive: true,
  createdAt: '2026-01-01T00:00:00.000Z',
  members: [
    { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role, instrumentIds: [1] },
    { userId: 21, username: 'zara', firstName: 'Zara', lastName: 'Cole', role: role === 'leader' ? 'member' : 'leader', instrumentIds: [2] },
    { userId: 12, username: 'alex2', firstName: 'Alex', lastName: 'Rivera', role: 'member', instrumentIds: [3] },
  ],
})

const option1 = (overrides = {}) => ({
  optionId: 501,
  revision: 1,
  date: '2030-10-03',
  startTime: '18:00',
  endTime: '20:00',
  startsAt: '2030-10-03T22:00:00.000Z',
  endsAt: '2030-10-04T00:00:00.000Z',
  ...overrides,
})

const option2 = (overrides = {}) => ({
  optionId: 502,
  revision: 1,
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
  version: 2,
  name: 'October rehearsal poll',
  location: 'Studio A',
  description: 'Choose your available slots.',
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
      templateSlotId: null,
      instrumentId: 1,
      instrumentName: 'Guitar',
      label: 'Lead Guitar',
      position: 1,
      musician: { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera' },
    },
    {
      slotId: 103,
      templateSlotId: null,
      instrumentId: 3,
      instrumentName: 'Bass',
      label: 'Bass',
      position: 2,
      musician: { userId: 12, username: 'alex2', firstName: 'Alex', lastName: 'Rivera' },
    },
  ],
  options: [option1(), option2()],
  responses: [
    {
      userId: 21,
      voteVersion: 1,
      needsResponse: false,
      answers: [
        { optionId: 501, optionRevision: 1, answer: 'yes' },
        { optionId: 502, optionRevision: 1, answer: 'no' },
      ],
    },
    {
      userId: 12,
      voteVersion: 0,
      needsResponse: true,
      answers: [],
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
  canManage: false,
  canVote: true,
  ...overrides,
})

const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status, message = 'Failed', details) =>
  new Response(JSON.stringify({ error: { code, message, ...(details ? { details } : {}) } }), { status })

const fetchMock = vi.fn()
let clients, role, currentPoll, availabilityHandler, getPollHandler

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
  role = 'member'
  currentPoll = makePoll()
  availabilityHandler = null
  getPollHandler = null

  if (!HTMLDialogElement.prototype.showModal) {
    HTMLDialogElement.prototype.showModal = function showModal() { this.open = true }
  }
  if (!HTMLDialogElement.prototype.close) {
    HTMLDialogElement.prototype.close = function close() { this.open = false }
  }

  fetchMock.mockReset().mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    const method = (options.method || 'GET').toUpperCase()
    if (path === '/users/me') return json({ user: alexUser, session: sessionFixture })
    if (path === '/bands') return json({ bands: [makeBand(role)] })
    if (path === '/bands/2') return json({ band: makeBand(role) })
    if (path === '/bands/2/events') return json({ events: [] })
    if (path === '/bands/2/polls') return json({ polls: [] })
    if (path === '/bands/2/polls/7' && method === 'GET') {
      if (getPollHandler) return getPollHandler(options)
      return currentPoll === null ? failure('POLL_NOT_FOUND', 404, 'Poll not found') : json({ poll: currentPoll })
    }
    if (path === '/bands/2/polls/7/availability' && method === 'PUT') {
      if (availabilityHandler) return availabilityHandler(options)
      throw new Error('Unexpected PUT /availability')
    }
    throw new Error(`Unexpected request ${method} ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  clients.forEach((client) => client.clear())
  focusManager.setFocused(undefined)
  vi.unstubAllGlobals()
})

describe('FE-V2-20 poll grid and own availability', () => {
  it('renders semantic columns with timezone, stable display-name/user-ID row order without roster rank, and enforces own-row permissions', async () => {
    // Leader is NOT assigned to any slot -> read-only even though canManage is true
    role = 'leader'
    currentPoll = makePoll({
      canManage: true,
      canVote: false,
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
          slotId: 103,
          templateSlotId: null,
          instrumentId: 3,
          instrumentName: 'Bass',
          label: 'Bass',
          position: 1,
          musician: { userId: 12, username: 'alex2', firstName: 'Alex', lastName: 'Rivera' },
        },
        {
          slotId: 104,
          templateSlotId: null,
          instrumentId: 1,
          instrumentName: 'Guitar',
          label: 'Guitar',
          position: 2,
          musician: { userId: 19, username: 'alex3', firstName: 'Alex', lastName: 'Rivera' },
        },
      ],
      responses: [
        {
          userId: 21,
          voteVersion: 1,
          needsResponse: false,
          answers: [
            { optionId: 501, optionRevision: 1, answer: 'yes' },
            { optionId: 502, optionRevision: 1, answer: 'no' },
          ],
        },
        { userId: 12, voteVersion: 0, needsResponse: true, answers: [] },
        { userId: 19, voteVersion: 1, needsResponse: false, answers: [{ optionId: 501, optionRevision: 1, answer: 'no' }, { optionId: 502, optionRevision: 1, answer: 'yes' }] },
      ],
    })

    mount()

    const table = await screen.findByRole('table')
    const scrollRegion = screen.getByRole('region', { name: 'Availability table' })
    expect(scrollRegion).toHaveAttribute('tabindex', '0')

    const columnHeaders = within(table).getAllByRole('columnheader')
    expect(columnHeaders).toHaveLength(3)
    expect(columnHeaders[0]).toHaveTextContent('Musician')
    expect(columnHeaders[1]).toHaveTextContent(/3 October 2030/)
    expect(columnHeaders[1]).toHaveTextContent(/6:00 PM – 8:00 PM/)
    expect(columnHeaders[1]).toHaveTextContent('America/New_York')
    expect(columnHeaders[2]).toHaveTextContent(/5 October 2030/)
    expect(columnHeaders[2]).toHaveTextContent(/2:00 PM – 4:30 PM/)
    expect(columnHeaders[2]).toHaveTextContent('America/New_York')

    // Stable display-name then userId ordering: userId 12 (@alex2) before userId 19 (@alex3), then Zara Cole
    const rowHeaders = within(table).getAllByRole('rowheader')
    expect(rowHeaders.map((cell) => cell.textContent)).toEqual([
      expect.stringContaining('@alex2'),
      expect.stringContaining('@alex3'),
      expect.stringContaining('@zara'),
    ])

    // Unassigned leader cannot edit any row
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Save availability' })).not.toBeInTheDocument()
    expect(screen.queryByText(/Maybe/i)).not.toBeInTheDocument()

    // Saved statuses render as explicit text
    const zaraRow = rowHeaders[2].closest('tr')
    expect(within(zaraRow).getByText('Yes')).toBeInTheDocument()
    expect(within(zaraRow).getByText('No')).toBeInTheDocument()
    const alex2Row = rowHeaders[0].closest('tr')
    expect(within(alex2Row).getAllByText('Unanswered')).toHaveLength(2)
  })

  it('requires Yes/No for every option, never defaults missing to No, sends exact keyed PUT with voteVersion 0 for absent row, and keeps drafts local', async () => {
    const user = userEvent.setup()
    // Viewer's own row is absent from poll.responses -> must use expectedVoteVersion: 0
    currentPoll = makePoll({
      canManage: true,
      canVote: true,
      responses: [
        {
          userId: 21,
          voteVersion: 1,
          needsResponse: false,
          answers: [
            { optionId: 501, optionRevision: 1, answer: 'yes' },
            { optionId: 502, optionRevision: 1, answer: 'no' },
          ],
        },
        { userId: 12, voteVersion: 0, needsResponse: true, answers: [] },
      ],
    })
    role = 'leader'

    const putRequests = []
    availabilityHandler = (options) => {
      const body = JSON.parse(options.body)
      const key = new Headers(options.headers).get('Idempotency-Key')
      putRequests.push({ body, key })
      currentPoll = makePoll({
        version: 2,
        canManage: true,
        canVote: true,
        responses: [
          ...currentPoll.responses.filter((row) => row.userId !== 17),
          { userId: 17, voteVersion: 1, needsResponse: false, answers: body.answers },
        ],
      })
      return json({ poll: currentPoll })
    }

    const { client } = mount()

    const table = await screen.findByRole('table')
    // Only own row (Alex Rivera (You)) has radios; other rows are read-only
    const ownRow = within(table).getByText(/\(You\)/).closest('tr')
    expect(within(ownRow).getAllByRole('radio')).toHaveLength(4)
    expect(within(table).getAllByRole('radio')).toHaveLength(4)
    expect(within(ownRow).getAllByText('Unanswered')).toHaveLength(2)

    const saveButton = screen.getByRole('button', { name: 'Save availability' })
    expect(saveButton).toBeDisabled()

    // Select Yes for option 1 only -> option 2 stays Unanswered, Save remains disabled, cache is untouched
    const opt1Yes = screen.getByRole('radio', { name: /Yes for Alex Rivera on .*3 October 2030/ })
    const opt2No = screen.getByRole('radio', { name: /No for Alex Rivera on .*5 October 2030/ })
    await user.click(opt1Yes)
    expect(opt1Yes).toBeChecked()
    expect(within(ownRow).getAllByText('Unanswered')).toHaveLength(1)
    expect(saveButton).toBeDisabled()
    expect(client.getQueryData(pollKeys.detail(2, 7)).responses.find((r) => r.userId === 17)).toBeUndefined()

    // Select No for option 2 -> Save enabled
    await user.click(opt2No)
    expect(saveButton).toBeEnabled()
    await user.click(saveButton)

    expect(await screen.findByText('Availability saved.')).toBeInTheDocument()
    expect(putRequests).toHaveLength(1)
    expect(putRequests[0].key).toMatch(/^[0-9a-f-]{36}$/i)
    expect(putRequests[0].body).toEqual({
      expectedVersion: 2,
      expectedVoteVersion: 0,
      answers: [
        { optionId: 501, optionRevision: 1, answer: 'yes' },
        { optionId: 502, optionRevision: 1, answer: 'no' },
      ],
    })
    expect(client.getQueryData(pollKeys.detail(2, 7)).responses.find((r) => r.userId === 17)?.voteVersion).toBe(1)

    // Repeated unchanged save sends voteVersion 1 and gives concise up-to-date notice
    await user.click(screen.getByRole('button', { name: 'Save availability' }))
    expect(await screen.findByText('Availability is already up to date.')).toBeInTheDocument()
    expect(putRequests).toHaveLength(2)
    expect(putRequests[1].body.expectedVoteVersion).toBe(1)
  })

  it('retries uncertain availability saves with the exact same Idempotency-Key and body', async () => {
    const user = userEvent.setup()
    const putRequests = []
    let attempt = 0
    availabilityHandler = (options) => {
      attempt += 1
      putRequests.push({
        key: new Headers(options.headers).get('Idempotency-Key'),
        body: JSON.parse(options.body),
      })
      if (attempt === 1) return failure('INTERNAL_ERROR', 503, 'Temporary error')
      currentPoll = makePoll({
        responses: [
          ...currentPoll.responses.filter((r) => r.userId !== 17),
          { userId: 17, voteVersion: 1, needsResponse: false, answers: JSON.parse(options.body).answers },
        ],
      })
      return json({ poll: currentPoll })
    }

    mount()
    await screen.findByRole('table')
    await user.click(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*3 October 2030/ }))
    await user.click(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*5 October 2030/ }))
    await user.click(screen.getByRole('button', { name: 'Save availability' }))

    const retryButton = await screen.findByRole('button', { name: 'Retry same request' })
    expect(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*3 October 2030/ })).toBeDisabled()

    await user.click(retryButton)
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument()
    expect(putRequests).toHaveLength(2)
    expect(putRequests[1].key).toBe(putRequests[0].key)
    expect(putRequests[1].body).toEqual(putRequests[0].body)
  })

  it('saves independently of other respondents without changing composition version and loads later answers on explicit Refresh', async () => {
    const user = userEvent.setup()
    mount()
    await screen.findByRole('table')

    // Another respondent (@alex2, userId 12) saves on the server; composition version stays 2
    currentPoll = makePoll({
      version: 2,
      responses: [
        currentPoll.responses[0],
        {
          userId: 12,
          voteVersion: 1,
          needsResponse: false,
          answers: [
            { optionId: 501, optionRevision: 1, answer: 'yes' },
            { optionId: 502, optionRevision: 1, answer: 'yes' },
          ],
        },
        currentPoll.responses[2],
      ],
    })

    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    const alex2Row = screen.getByText(/@alex2/).closest('tr')
    await waitFor(() => expect(within(alex2Row).getAllByText('Yes')).toHaveLength(2))

    // Verify Refresh sent X-bandos-activity: user
    const getCalls = fetchMock.mock.calls.filter(([url, opts]) =>
      new URL(url).pathname.endsWith('/bands/2/polls/7') && (opts?.method || 'GET') === 'GET')
    expect(new Headers(getCalls.at(-1)[1]?.headers).get('X-bandos-activity')).toBe('user')

    // Viewer saves independently with composition version 2 and own voteVersion 0
    availabilityHandler = (options) => {
      const body = JSON.parse(options.body)
      expect(body.expectedVersion).toBe(2)
      expect(body.expectedVoteVersion).toBe(0)
      currentPoll = makePoll({
        version: 2,
        responses: [
          ...currentPoll.responses.filter((r) => r.userId !== 17),
          { userId: 17, voteVersion: 1, needsResponse: false, answers: body.answers },
        ],
      })
      return json({ poll: currentPoll })
    }

    await user.click(screen.getByRole('radio', { name: /No for Alex Rivera on .*3 October 2030/ }))
    await user.click(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*5 October 2030/ }))
    await user.click(screen.getByRole('button', { name: 'Save availability' }))
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument()
  })

  it('protects dirty draft from passive focus refetch, confirms discard before Refresh, and blocks navigation while dirty', async () => {
    const user = userEvent.setup()
    mount()
    await screen.findByRole('table')

    const opt1Yes = screen.getByRole('radio', { name: /Yes for Alex Rivera on .*3 October 2030/ })
    await user.click(opt1Yes)
    expect(opt1Yes).toBeChecked()

    // Passive focus refetch returns updated server state for another row, but must NOT wipe local dirty draft
    currentPoll = makePoll({
      responses: [
        currentPoll.responses[0],
        {
          userId: 12,
          voteVersion: 1,
          needsResponse: false,
          answers: [
            { optionId: 501, optionRevision: 1, answer: 'no' },
            { optionId: 502, optionRevision: 1, answer: 'no' },
          ],
        },
        currentPoll.responses[2],
      ],
    })
    await act(async () => { focusManager.setFocused(false); focusManager.setFocused(true) })
    expect(opt1Yes).toBeChecked()

    // Explicit Refresh while dirty asks for confirmation; Keep editing preserves draft without refetching
    const getCountBefore = fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/bands/2/polls/7')).length
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(screen.getByRole('heading', { name: 'Discard your unsaved availability changes?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(opt1Yes).toBeChecked()
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/bands/2/polls/7')).length).toBe(getCountBefore)

    // Navigating away while dirty triggers UnsavedNavigationDialog
    await user.click(screen.getByRole('link', { name: 'Back' }))
    expect(screen.getByRole('heading', { name: 'Discard your unsaved changes?' })).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Keep editing' }))
    expect(opt1Yes).toBeChecked()

    // Confirming Discard and refresh clears draft and refetches
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    await user.click(screen.getByRole('button', { name: 'Discard and refresh' }))
    await waitFor(() => expect(opt1Yes).not.toBeChecked())
    expect(fetchMock.mock.calls.filter(([url]) => new URL(url).pathname.endsWith('/bands/2/polls/7')).length).toBe(getCountBefore + 1)
  })

  it('recovers explicitly when options are revised or own row is stale, preserving unchanged answers and requiring re-answer', async () => {
    const user = userEvent.setup()
    currentPoll = makePoll({
      responses: [
        currentPoll.responses[0],
        currentPoll.responses[1],
        {
          userId: 17,
          voteVersion: 1,
          needsResponse: false,
          answers: [
            { optionId: 501, optionRevision: 1, answer: 'yes' },
            { optionId: 502, optionRevision: 1, answer: 'yes' },
          ],
        },
      ],
    })

    let putAttempt = 0
    const receivedBodies = []
    availabilityHandler = (options) => {
      putAttempt += 1
      const body = JSON.parse(options.body)
      receivedBodies.push(body)
      if (putAttempt === 1) {
        // Server moved to version 3: option 502 revised to rev 2 (answers for 502 cleared), option 501 unchanged
        currentPoll = makePoll({
          version: 3,
          options: [option1(), option2({ revision: 2, endTime: '17:00' })],
          responses: [
            {
              ...currentPoll.responses[0],
              needsResponse: true,
              answers: [{ optionId: 501, optionRevision: 1, answer: 'yes' }],
            },
            currentPoll.responses[1],
            {
              userId: 17,
              voteVersion: 1,
              needsResponse: true,
              answers: [{ optionId: 501, optionRevision: 1, answer: 'yes' }],
            },
          ],
        })
        return failure('STALE_VERSION', 409, 'Version conflict')
      }
      currentPoll = makePoll({
        version: 3,
        options: [option1(), option2({ revision: 2, endTime: '17:00' })],
        responses: [
          {
            ...currentPoll.responses[0],
            needsResponse: true,
            answers: [{ optionId: 501, optionRevision: 1, answer: 'yes' }],
          },
          currentPoll.responses[1],
          { userId: 17, voteVersion: 2, needsResponse: false, answers: body.answers },
        ],
      })
      return json({ poll: currentPoll })
    }

    mount()
    await screen.findByRole('table')

    // Edit option 1 to No and submit -> 409 STALE_VERSION
    await user.click(screen.getByRole('radio', { name: /No for Alex Rivera on .*3 October 2030/ }))
    await user.click(screen.getByRole('button', { name: 'Save availability' }))

    // Draft is preserved until user explicitly reloads
    expect(await screen.findByText(/This record changed since you loaded it/)).toBeInTheDocument()
    expect(screen.getByRole('radio', { name: /No for Alex Rivera on .*3 October 2030/ })).toBeChecked()

    await user.click(screen.getByRole('button', { name: 'Reload latest' }))
    await user.click(screen.getByRole('button', { name: 'Discard changes and reload' }))

    // Option 1 preserved saved 'Yes'; revised option 2 is Unanswered and Save is disabled until answered
    await waitFor(() => expect(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*3 October 2030/ })).toBeChecked())
    const ownRow = screen.getByText(/\(You\)/).closest('tr')
    expect(within(ownRow).getByText('Unanswered')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Save availability' })).toBeDisabled()

    // Answer revised option 2 and save -> sends version 3 and optionRevision 2
    await user.click(screen.getByRole('radio', { name: /No for Alex Rivera on .*5 October 2030/ }))
    await user.click(screen.getByRole('button', { name: 'Save availability' }))
    expect(await screen.findByText('Availability saved.')).toBeInTheDocument()
    expect(receivedBodies[1]).toEqual({
      expectedVersion: 3,
      expectedVoteVersion: 1,
      answers: [
        { optionId: 501, optionRevision: 1, answer: 'yes' },
        { optionId: 502, optionRevision: 2, answer: 'no' },
      ],
    })
  })

  it('handles removed invitee keeping visible-to-band read access, closed polls read-only, and all-elapsed/empty-invitee open polls', async () => {
    const user = userEvent.setup()

    // 1. Removed invitee submitting gets 404 from PUT /availability -> reloads visible poll as read-only
    availabilityHandler = () => {
      currentPoll = makePoll({
        version: 3,
        canVote: false,
        slots: currentPoll.slots.filter((slot) => slot.musician?.userId !== 17),
        responses: currentPoll.responses.filter((row) => row.userId !== 17),
      })
      return failure('POLL_NOT_FOUND', 404, 'Poll not found')
    }

    const { router } = mount()
    await screen.findByRole('table')
    await user.click(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*3 October 2030/ }))
    await user.click(screen.getByRole('radio', { name: /Yes for Alex Rivera on .*5 October 2030/ }))
    await user.click(screen.getByRole('button', { name: 'Save availability' }))

    expect(await screen.findByText('You are no longer invited to answer this poll. The poll has been updated.')).toBeInTheDocument()
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()
    expect(screen.getByText(/Zara Cole/)).toBeInTheDocument()

    // 2. Closed finalized poll stays read-only with closing answers and rehearsal link
    currentPoll = makePoll({
      state: 'finalized',
      finalizedEventId: 91,
      canVote: false,
    })
    await user.click(screen.getByRole('button', { name: 'Refresh' }))
    expect(await screen.findByText(/This poll is finalized\. Saved closing answers are read-only\./)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'View finalized rehearsal' })).toHaveAttribute('href', '/bands/2/events/91')
    expect(screen.queryByRole('radio')).not.toBeInTheDocument()

    // 3. All-elapsed and empty-invitee open poll remains open with leader repair/cancel prompt
    role = 'leader'
    currentPoll = makePoll({
      state: 'open',
      canManage: true,
      canVote: false,
      slots: [
        {
          slotId: 101,
          templateSlotId: 1,
          instrumentId: 2,
          instrumentName: 'Drums',
          label: 'Drums',
          position: 0,
          musician: null,
        },
      ],
      options: [
        option1({
          date: '2020-01-10',
          startsAt: '2020-01-10T23:00:00.000Z',
          endsAt: '2020-01-11T01:00:00.000Z',
        }),
      ],
      responses: [],
    })
    await act(async () => { await router.navigate('/bands/2') })
    await act(async () => { await router.navigate('/bands/2/polls/7') })

    expect(await screen.findByText(/No musicians are currently invited\. This poll remains open/)).toBeInTheDocument()
    expect(screen.getByText(/All proposed times have passed\. This poll remains open/)).toBeInTheDocument()
    expect(screen.getByText('Elapsed')).toBeInTheDocument()
    expect(screen.getAllByRole('link', { name: 'Edit poll' }).length).toBeGreaterThanOrEqual(1)
  })
})

// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { pollKeys } from '../features/bands/queries.js'
import { resolveLocalDateTime } from '../features/events/schedule.js'
import {
  classifyPollOptionsImpact,
  createPollOptions,
  validatePollOptions,
} from '../features/polls/pollForm.js'

const leader = {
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

function makeBand(overrides = {}) {
  return {
    bandId: 2,
    name: 'The Waves',
    currentUserRole: 'leader',
    version: 4,
    instruments: [
      { instrumentId: 1, name: 'Guitar' },
      { instrumentId: 2, name: 'Drums' },
      { instrumentId: 3, name: 'Bass' },
    ],
    instrumentation: [
      { slotId: 11, instrumentId: 1, label: 'Lead Guitar', position: 0 },
      { slotId: 12, instrumentId: 2, label: 'Drums', position: 1 },
    ],
    defaultLineup: {
      version: 1,
      isApplicable: true,
      invalidReasons: [],
      assignments: [
        { slotId: 11, userId: 17 },
        { slotId: 12, userId: 21 },
      ],
    },
    isActive: true,
    createdAt: '2026-01-01T00:00:00.000Z',
    members: [
      { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera', role: 'leader', instrumentIds: [1, 3] },
      { userId: 21, username: 'sam', firstName: 'Sam', lastName: 'Patel', role: 'member', instrumentIds: [2] },
      { userId: 22, username: 'jordan', firstName: 'Jordan', lastName: 'Lee', role: 'member', instrumentIds: [1, 2] },
    ],
    ...overrides,
  }
}

function makeOption(overrides = {}) {
  const base = {
    optionId: 501,
    revision: 1,
    date: '2031-06-15',
    startTime: '18:00',
    endTime: '20:00',
    timezone: 'UTC',
    ...overrides,
  }
  const startsAt = overrides.startsAt ?? resolveLocalDateTime(base.date, base.startTime, base.timezone).toISOString()
  const endsAt = overrides.endsAt ?? resolveLocalDateTime(base.date, base.endTime, base.timezone).toISOString()
  return {
    optionId: base.optionId,
    revision: base.revision,
    date: base.date,
    startTime: base.startTime,
    endTime: base.endTime,
    startsAt,
    endsAt,
  }
}

function makePoll(overrides = {}) {
  const timezone = overrides.timezone ?? 'UTC'
  const options = overrides.options ?? [
    makeOption({ optionId: 501, revision: 1, date: '2031-06-15', startTime: '18:00', endTime: '20:00', timezone }),
    makeOption({ optionId: 502, revision: 2, date: '2031-06-16', startTime: '19:00', endTime: '21:00', timezone }),
  ]
  return {
    pollId: 9,
    bandId: 2,
    version: 3,
    name: 'June rehearsal poll',
    location: 'Studio A',
    description: 'Bring charts.',
    timezone,
    state: 'open',
    hideFromUninvited: false,
    slots: [
      {
        slotId: 101,
        templateSlotId: 11,
        instrumentId: 1,
        instrumentName: 'Guitar',
        label: 'Lead Guitar',
        position: 0,
        musician: { userId: 17, username: 'alex', firstName: 'Alex', lastName: 'Rivera' },
      },
      {
        slotId: 102,
        templateSlotId: 12,
        instrumentId: 2,
        instrumentName: 'Drums',
        label: 'Drums',
        position: 1,
        musician: { userId: 21, username: 'sam', firstName: 'Sam', lastName: 'Patel' },
      },
    ],
    options,
    responses: [
      {
        userId: 17,
        voteVersion: 1,
        needsResponse: false,
        answers: options.map((option) => ({ optionId: option.optionId, optionRevision: option.revision, answer: 'yes' })),
      },
      {
        userId: 21,
        voteVersion: 1,
        needsResponse: false,
        answers: options.map((option) => ({ optionId: option.optionId, optionRevision: option.revision, answer: 'no' })),
      },
    ],
    finalizedEventId: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-02T00:00:00.000Z',
    canManage: true,
    canVote: true,
    ...overrides,
  }
}

function jsonResponse(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const fetchMock = vi.fn()
const clients = []

function renderApp(initialEntries, queryClient = createBandosQueryClient()) {
  queryClient.setDefaultOptions({
    ...queryClient.getDefaultOptions(),
    queries: { ...queryClient.getDefaultOptions().queries, retryDelay: 0 },
  })
  clients.push(queryClient)
  const router = createMemoryRouter(routes, { initialEntries })
  render(
    <QueryClientProvider client={queryClient}>
      <SessionBoundary>
        <RouterProvider router={router} />
      </SessionBoundary>
    </QueryClientProvider>,
  )
  return { router, queryClient }
}

beforeEach(() => {
  HTMLDialogElement.prototype.showModal ??= function showModal() { this.open = true }
  HTMLDialogElement.prototype.close ??= function close() { this.open = false }
  fetchMock.mockReset()
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  while (clients.length) clients.pop().clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('FE-V2-19 poll composition validation helpers', () => {
  it('enforces DST gaps, allows DST fall-back overlap via earlier occurrence, and rejects duplicate resolved ranges', () => {
    const now = new Date('2030-01-01T00:00:00.000Z')
    const gap = validatePollOptions([
      { key: 'a', optionId: null, clientKey: 'k1', date: '2031-03-09', startTime: '02:30', endTime: '04:00' },
    ], 'America/New_York', now)
    expect(gap.optionErrors.a?.startTime).toMatch(/does not exist/i)

    const overlap = validatePollOptions([
      { key: 'a', optionId: null, clientKey: 'k1', date: '2031-11-02', startTime: '01:30', endTime: '02:30' },
    ], 'America/New_York', now)
    expect(overlap.optionsError).toBeNull()
    expect(overlap.optionErrors).toEqual({})
    expect(resolveLocalDateTime('2031-11-02', '01:30', 'America/New_York').toISOString()).toBe('2031-11-02T05:30:00.000Z')

    const duplicate = validatePollOptions([
      { key: 'a', optionId: null, clientKey: 'k1', date: '2031-06-15', startTime: '18:00', endTime: '20:00' },
      { key: 'b', optionId: null, clientKey: 'k2', date: '2031-06-15', startTime: '18:00', endTime: '20:00' },
    ], 'UTC', now)
    expect(duplicate.optionsError).toMatch(/duplicate/i)
    expect(duplicate.optionErrors.b?.startTime).toMatch(/duplicates/i)
  })

  it('allows unchanged elapsed options on edit while rejecting changed or newly added elapsed options', () => {
    const now = new Date('2031-06-20T12:00:00.000Z')
    const elapsedOption = makeOption({ optionId: 501, revision: 1, date: '2031-06-15', startTime: '18:00', endTime: '20:00', timezone: 'UTC' })
    const rows = createPollOptions([elapsedOption])

    const unchanged = validatePollOptions(rows, 'UTC', now)
    expect(unchanged.optionsError).toBeNull()
    expect(unchanged.optionErrors).toEqual({})

    const edited = validatePollOptions([{ ...rows[0], endTime: '21:00' }], 'UTC', now)
    expect(edited.optionErrors[rows[0].key]?.startTime).toMatch(/future/i)

    const addedElapsed = validatePollOptions([
      ...rows,
      { key: 'new', optionId: null, clientKey: 'k2', date: '2031-06-16', startTime: '18:00', endTime: '20:00' },
    ], 'UTC', now)
    expect(addedElapsed.optionErrors.new?.startTime).toMatch(/future/i)
  })

  it('distinguishes label-only timezone aliases from meaningful timezone shifts', () => {
    const options = createPollOptions([
      makeOption({ optionId: 501, revision: 1, date: '2031-06-15', startTime: '18:00', endTime: '20:00', timezone: 'UTC' }),
    ])
    const alias = classifyPollOptionsImpact(options, options, 'Etc/UTC', 'UTC')
    expect(alias.timezoneImpact).toBe('alias')
    expect(alias.triggersUpdateEmails).toBe(false)
    expect(alias.unchangedCount).toBe(1)

    const meaningful = classifyPollOptionsImpact(options, options, 'America/New_York', 'UTC')
    expect(meaningful.timezoneImpact).toBe('meaningful')
    expect(meaningful.triggersUpdateEmails).toBe(true)
    expect(meaningful.changedCount).toBe(1)
  })
})

describe('FE-V2-19 CreatePoll and EditPoll workflows', () => {
  it('starts from band template with no musicians, requires at least one musician, maps default locally with confirmation, and sends exact keyed creation POST without creating an event', async () => {
    const user = userEvent.setup()
    const band = makeBand()
    const requests = []
    let createdPoll = null

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname
      const body = init.body ? JSON.parse(init.body) : undefined
      requests.push({ method, path, body, headers: new Headers(init.headers) })

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      if (path === '/api/v1/bands/2/polls' && method === 'POST') {
        createdPoll = makePoll({
          pollId: 44,
          version: 1,
          name: body.name,
          location: body.location,
          description: body.description,
          timezone: body.timezone,
          hideFromUninvited: body.hideFromUninvited,
        })
        return jsonResponse({ data: { poll: createdPoll } }, 201)
      }
      if (path === '/api/v1/bands/2/polls/44' && method === 'GET') {
        return jsonResponse({ data: { poll: createdPoll } })
      }
      if (path === '/api/v1/bands/2/polls' && method === 'GET') {
        return jsonResponse({ data: { polls: createdPoll ? [createdPoll] : [] } })
      }
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    const { queryClient } = renderApp(['/bands/2/polls/new'])

    expect(await screen.findByRole('heading', { name: 'Create rehearsal poll' })).toBeInTheDocument()
    expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('')
    expect(screen.getByLabelText('Slot 2 musician')).toHaveValue('')

    await user.type(screen.getByLabelText('Name'), '  Autumn Rehearsal Poll  ')
    await user.type(screen.getByLabelText('Location'), '  Room 4B  ')
    fireEvent.change(screen.getByLabelText('Poll timezone'), { target: { value: 'UTC' } })
    fireEvent.change(screen.getByLabelText('Option 1 date'), { target: { value: '2031-07-10' } })
    fireEvent.change(screen.getByLabelText('Option 1 start time'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByLabelText('Option 1 end time'), { target: { value: '20:00' } })

    // Submitting with no selected musicians is blocked on creation.
    await user.click(screen.getByRole('button', { name: 'Create poll and invite musicians' }))
    expect(await screen.findByText('Select at least one musician to invite.')).toBeInTheDocument()
    expect(requests.filter((item) => item.method === 'POST')).toHaveLength(0)

    // Select a musician manually and add an extra custom slot, then apply default -> asks for overwrite confirmation.
    await user.selectOptions(screen.getByLabelText('Slot 1 musician'), '22')
    await user.click(screen.getByRole('button', { name: 'Add slot' }))
    await user.selectOptions(screen.getByLabelText('Slot 3 instrument'), '3')
    await user.click(screen.getByRole('button', { name: 'Apply default lineup' }))
    const dialog = screen.getByRole('dialog', { name: 'Overwrite current musician selections?' })
    await user.click(within(dialog).getByRole('button', { name: 'Apply default' }))

    expect(screen.getByLabelText('Slot 1 musician')).toHaveValue('17')
    expect(screen.getByLabelText('Slot 2 musician')).toHaveValue('21')
    expect(screen.getByLabelText('Slot 3 musician')).toHaveValue('')

    await user.click(screen.getByLabelText('Hide from uninvited band members'))
    await user.click(screen.getByRole('button', { name: 'Create poll and invite musicians' }))

    expect(await screen.findByText('Rehearsal poll created and invitations queued.')).toBeInTheDocument()

    const post = requests.find((item) => item.method === 'POST' && item.path === '/api/v1/bands/2/polls')
    expect(post).toBeDefined()
    expect(post.headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
    expect(post.body).toEqual({
      name: 'Autumn Rehearsal Poll',
      location: 'Room 4B',
      description: null,
      timezone: 'UTC',
      hideFromUninvited: true,
      templateVersion: 4,
      slots: [
        { clientKey: expect.any(String), templateSlotId: 11, instrumentId: 1, label: 'Lead Guitar', userId: 17 },
        { clientKey: expect.any(String), templateSlotId: 12, instrumentId: 2, label: 'Drums', userId: 21 },
        { clientKey: expect.any(String), templateSlotId: null, instrumentId: 3, label: 'Bass', userId: null },
      ],
      options: [
        { clientKey: expect.any(String), date: '2031-07-10', startTime: '18:00', endTime: '20:00' },
      ],
    })
    // Ensure no event was created or cached.
    expect(requests.some((item) => item.path.includes('/events'))).toBe(false)
    expect(queryClient.getQueryData(['private', 'band', 2, 'events'])).toBeUndefined()
  }, 15_000)

  it('enforces 30-option and 50-slot bounds', async () => {
    const manySlots = Array.from({ length: 49 }, (_, index) => ({
      slotId: 100 + index,
      instrumentId: 1,
      label: `Guitar ${index + 1}`,
      position: index,
    }))
    const band = makeBand({ instrumentation: manySlots, defaultLineup: null })

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    renderApp(['/bands/2/polls/new'])
    expect(await screen.findByRole('heading', { name: 'Create rehearsal poll' })).toBeInTheDocument()

    const addSlot = screen.getByRole('button', { name: 'Add slot' })
    fireEvent.click(addSlot)
    expect(addSlot).toBeDisabled()
    expect(screen.getByText(/Maximum of 50 slots reached/i)).toBeInTheDocument()

    const addOption = screen.getByRole('button', { name: 'Add option' })
    for (let i = 0; i < 29; i += 1) {
      fireEvent.click(addOption)
    }
    expect(addOption).toBeDisabled()
    expect(screen.getByText('Maximum of 30 options reached.')).toBeInTheDocument()
  }, 15_000)

  it('adopts inline custom instrument band version on create while preserving draft and supports private cancel', async () => {
    const user = userEvent.setup()
    const band = makeBand({ defaultLineup: null })
    let postBody = null

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname
      const body = init.body ? JSON.parse(init.body) : undefined

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      if (path === '/api/v1/bands/2/instruments' && method === 'POST') {
        const updatedBand = {
          ...band,
          version: 5,
          instruments: [...band.instruments, { instrumentId: 99, name: 'Baritone Sax' }],
        }
        return jsonResponse({ data: { instrument: { instrumentId: 99, name: 'Baritone Sax' }, band: updatedBand } }, 201)
      }
      if (path === '/api/v1/bands/2/polls' && method === 'POST') {
        postBody = body
        return jsonResponse({ data: { poll: makePoll({ pollId: 55, version: 1, name: body.name }) } }, 201)
      }
      if (path === '/api/v1/bands/2/polls/55' && method === 'GET') {
        return jsonResponse({ data: { poll: makePoll({ pollId: 55, version: 1, name: postBody.name }) } })
      }
      if (path === '/api/v1/bands/2/events' && method === 'GET') return jsonResponse({ data: { events: [] } })
      if (path === '/api/v1/bands/2/polls' && method === 'GET') return jsonResponse({ data: { polls: [] } })
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    renderApp(['/bands/2/polls/new'])
    expect(await screen.findByRole('heading', { name: 'Create rehearsal poll' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Name'), 'Horn Section Poll')
    await user.type(screen.getByLabelText('Location'), 'Rehearsal Loft')
    fireEvent.change(screen.getByLabelText('Poll timezone'), { target: { value: 'UTC' } })
    fireEvent.change(screen.getByLabelText('Option 1 date'), { target: { value: '2031-08-01' } })
    fireEvent.change(screen.getByLabelText('Option 1 start time'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByLabelText('Option 1 end time'), { target: { value: '20:00' } })
    await user.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')

    // Inline custom instrument save adopts band.version=5 while preserving draft.
    await user.click(screen.getByRole('button', { name: 'Add custom instrument for slot 2' }))
    await user.type(screen.getByLabelText('Custom instrument name'), 'Baritone Sax')
    await user.click(screen.getByRole('button', { name: 'Save instrument' }))
    expect(await screen.findByText(/Added “Baritone Sax” to the band catalog/i)).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toHaveValue('Horn Section Poll')

    // Private cancel prompts and stays if Keep editing is chosen; no poll POST sent yet.
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const leaveDialog = screen.getByRole('dialog')
    await user.click(within(leaveDialog).getByRole('button', { name: 'Keep editing' }))
    expect(postBody).toBeNull()

    // Submit uses updated templateVersion: 5 from inline catalog save.
    await user.click(screen.getByRole('button', { name: 'Create poll and invite musicians' }))
    await waitFor(() => expect(postBody).not.toBeNull())
    expect(postBody.templateVersion).toBe(5)
    expect(postBody.slots[1].instrumentId).toBe(99)
  })

  it('discards local draft on private cancel without sending any poll mutation', async () => {
    const user = userEvent.setup()
    const band = makeBand()
    const mutations = []

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname
      if (method !== 'GET') mutations.push({ method, path })

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      if (path === '/api/v1/bands/2/events') return jsonResponse({ data: { events: [] } })
      if (path === '/api/v1/bands/2/polls') return jsonResponse({ data: { polls: [] } })
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    renderApp(['/bands/2/polls/new'])
    expect(await screen.findByRole('heading', { name: 'Create rehearsal poll' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Name'), 'Draft Poll')
    await user.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    const leaveDialog = screen.getByRole('dialog')
    await user.click(within(leaveDialog).getByRole('button', { name: 'Discard changes' }))

    expect(await screen.findByRole('heading', { name: 'Schedule' })).toBeInTheDocument()
    expect(mutations).toHaveLength(0)
  })

  it('retries uncertain creation failure with the exact same Idempotency-Key and clientKeys', async () => {
    const user = userEvent.setup()
    const band = makeBand()
    const posts = []

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname
      const body = init.body ? JSON.parse(init.body) : undefined

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      if (path === '/api/v1/bands/2/polls' && method === 'POST') {
        posts.push({ key: new Headers(init.headers).get('Idempotency-Key'), body })
        if (posts.length === 1) throw new TypeError('Network failure')
        return jsonResponse({ data: { poll: makePoll({ pollId: 60, version: 1, name: body.name }) } }, 201)
      }
      if (path === '/api/v1/bands/2/polls/60' && method === 'GET') {
        return jsonResponse({ data: { poll: makePoll({ pollId: 60, version: 1, name: 'Retry Poll' }) } })
      }
      if (path === '/api/v1/bands/2/polls' && method === 'GET') return jsonResponse({ data: { polls: [] } })
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    renderApp(['/bands/2/polls/new'])
    expect(await screen.findByRole('heading', { name: 'Create rehearsal poll' })).toBeInTheDocument()

    await user.type(screen.getByLabelText('Name'), 'Retry Poll')
    await user.type(screen.getByLabelText('Location'), 'Studio C')
    fireEvent.change(screen.getByLabelText('Poll timezone'), { target: { value: 'UTC' } })
    fireEvent.change(screen.getByLabelText('Option 1 date'), { target: { value: '2031-09-01' } })
    fireEvent.change(screen.getByLabelText('Option 1 start time'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByLabelText('Option 1 end time'), { target: { value: '20:00' } })
    await user.selectOptions(screen.getByLabelText('Slot 1 musician'), '17')

    await user.click(screen.getByRole('button', { name: 'Create poll and invite musicians' }))
    expect(await screen.findByRole('button', { name: 'Retry same request' })).toBeInTheDocument()
    expect(screen.getByLabelText('Name')).toBeDisabled()

    await user.click(screen.getByRole('button', { name: 'Retry same request' }))
    expect(await screen.findByText('Rehearsal poll created and invitations queued.')).toBeInTheDocument()

    expect(posts).toHaveLength(2)
    expect(posts[1].key).toBe(posts[0].key)
    expect(posts[1].body).toEqual(posts[0].body)
  })

  it('edits an open poll with stable IDs, excludes read-only option fields, shows revision/lineup feedback, and allows empty lineup with warning', async () => {
    const user = userEvent.setup()
    const band = makeBand()
    const initialPoll = makePoll()
    const patches = []

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname
      const body = init.body ? JSON.parse(init.body) : undefined

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      if (path === '/api/v1/bands/2/polls/9' && method === 'GET') {
        return jsonResponse({ data: { poll: initialPoll } })
      }
      if (path === '/api/v1/bands/2/polls/9' && method === 'PATCH') {
        patches.push({ key: new Headers(init.headers).get('Idempotency-Key'), body })
        return jsonResponse({ data: { poll: { ...initialPoll, version: 4, slots: initialPoll.slots.map((s) => ({ ...s, musician: null })), responses: [] } } })
      }
      if (path === '/api/v1/bands/2/polls' && method === 'GET') return jsonResponse({ data: { polls: [initialPoll] } })
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    renderApp(['/bands/2/polls/9/edit'])
    expect(await screen.findByRole('heading', { name: 'Edit rehearsal poll' })).toBeInTheDocument()

    // Unchanged options show revision retention.
    expect(screen.getByText(/Unchanged \(rev 1\) — existing answers will be retained/i)).toBeInTheDocument()
    expect(screen.getByText(/Unchanged \(rev 2\) — existing answers will be retained/i)).toBeInTheDocument()

    // Edit option 1 end time -> shows new revision needing fresh answers; add option 3.
    fireEvent.change(screen.getByLabelText('Option 1 end time'), { target: { value: '21:00' } })
    expect(screen.getByText(/Changed option \(was rev 1\) — starts a new revision requiring fresh answers/i)).toBeInTheDocument()
    await user.click(screen.getByRole('button', { name: 'Add option' }))
    fireEvent.change(screen.getByLabelText('Option 3 date'), { target: { value: '2031-06-18' } })
    fireEvent.change(screen.getByLabelText('Option 3 start time'), { target: { value: '18:00' } })
    fireEvent.change(screen.getByLabelText('Option 3 end time'), { target: { value: '19:30' } })

    // Replace slot 1 musician -> explains replacement never inherits answers.
    await user.selectOptions(screen.getByLabelText('Slot 1 musician'), '22')
    expect(screen.getAllByText(/Replacements never inherit previous answers/i).length).toBeGreaterThanOrEqual(1)

    // Now clear both musicians -> allowed on edit, explains removal without band removal and no empty-lineup finalization promise.
    await user.selectOptions(screen.getByLabelText('Slot 1 musician'), '')
    await user.selectOptions(screen.getByLabelText('Slot 2 musician'), '')
    expect(screen.getByText(/No musicians will be invited after saving\. The poll will remain open, and cannot be finalized/i)).toBeInTheDocument()
    expect(screen.getAllByText(/They remain in the band/i).length).toBeGreaterThanOrEqual(2)

    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('Rehearsal poll saved.')).toBeInTheDocument()

    expect(patches).toHaveLength(1)
    expect(patches[0].key).toMatch(/^[0-9a-f-]{36}$/i)
    expect(patches[0].body).toEqual({
      expectedVersion: 3,
      slots: [
        { slotId: 101, templateSlotId: 11, instrumentId: 1, label: 'Lead Guitar', userId: null },
        { slotId: 102, templateSlotId: 12, instrumentId: 2, label: 'Drums', userId: null },
      ],
      options: [
        { optionId: 501, date: '2031-06-15', startTime: '18:00', endTime: '21:00' },
        { optionId: 502, date: '2031-06-16', startTime: '19:00', endTime: '21:00' },
        { clientKey: expect.any(String), date: '2031-06-18', startTime: '18:00', endTime: '19:30' },
      ],
    })
    for (const option of patches[0].body.options) {
      expect(option).not.toHaveProperty('revision')
      expect(option).not.toHaveProperty('startsAt')
      expect(option).not.toHaveProperty('endsAt')
    }
  })

  it('keeps leader composition independent of vote-only refetches, resists dirty overwrite, requires explicit reload on stale conflict, and ceases editing when closed', async () => {
    const user = userEvent.setup()
    const band = makeBand()
    let currentPoll = makePoll({ version: 3 })
    let patchBehavior = 'succeed'

    fetchMock.mockImplementation(async (input, init = {}) => {
      const url = typeof input === 'string' ? input : input.url
      const method = init.method ?? 'GET'
      const path = new URL(url).pathname
      const body = init.body ? JSON.parse(init.body) : undefined

      if (path === '/api/v1/users/me') return jsonResponse({ data: { user: leader, session: sessionFixture } })
      if (path === '/api/v1/bands') return jsonResponse({ data: { bands: [band] } })
      if (path === '/api/v1/bands/2') return jsonResponse({ data: { band } })
      if (path === '/api/v1/bands/2/polls/9' && method === 'GET') {
        return jsonResponse({ data: { poll: currentPoll } })
      }
      if (path === '/api/v1/bands/2/polls/9' && method === 'PATCH') {
        if (patchBehavior === 'stale') {
          return jsonResponse({ error: { code: 'STALE_VERSION', message: 'Stale poll version' } }, 409)
        }
        if (patchBehavior === 'closed') {
          currentPoll = { ...currentPoll, state: 'cancelled', version: currentPoll.version + 1, canVote: false }
          return jsonResponse({ error: { code: 'POLL_CLOSED', message: 'Poll is closed' } }, 409)
        }
        currentPoll = { ...currentPoll, ...body, version: currentPoll.version + 1 }
        return jsonResponse({ data: { poll: currentPoll } })
      }
      if (path === '/api/v1/bands/2/polls' && method === 'GET') return jsonResponse({ data: { polls: [currentPoll] } })
      throw new Error(`Unexpected request: ${method} ${path}`)
    })

    const { queryClient } = renderApp(['/bands/2/polls/9/edit'])
    expect(await screen.findByRole('heading', { name: 'Edit rehearsal poll' })).toBeInTheDocument()

    // Leader starts editing name locally.
    const nameInput = screen.getByLabelText('Name')
    await user.clear(nameInput)
    await user.type(nameInput, 'Updated Poll Name')

    // Simulate a vote-only update arriving via refetch: responses change, poll.version stays 3.
    currentPoll = {
      ...currentPoll,
      responses: currentPoll.responses.map((row) =>
        row.userId === 21 ? { ...row, voteVersion: 2, answers: row.answers.map((a) => ({ ...a, answer: 'yes' })) } : row,
      ),
    }
    await act(async () => {
      await queryClient.invalidateQueries({ queryKey: pollKeys.detail(2, 9) })
    })
    // Dirty draft is preserved and not overwritten.
    expect(screen.getByLabelText('Name')).toHaveValue('Updated Poll Name')

    // Stale conflict requires explicit reload.
    patchBehavior = 'stale'
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByRole('button', { name: 'Reload latest' })).toBeInTheDocument()

    currentPoll = { ...currentPoll, version: 4, name: 'Concurrent Leader Edit' }
    await user.click(screen.getByRole('button', { name: 'Reload latest' }))
    await user.click(screen.getByRole('button', { name: 'Discard changes and reload' }))
    await waitFor(() => expect(screen.getByLabelText('Name')).toHaveValue('Concurrent Leader Edit'))

    // When poll closes on submit (POLL_CLOSED), form ceases editing and redirects to PollDetail with closed notice.
    await user.type(screen.getByLabelText('Name'), ' More')
    patchBehavior = 'closed'
    await user.click(screen.getByRole('button', { name: 'Save changes' }))
    expect(await screen.findByText('This poll is closed and can no longer be edited.')).toBeInTheDocument()
  })
})

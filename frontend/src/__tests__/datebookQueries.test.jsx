// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen, waitFor } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MemoryRouter } from 'react-router-dom'
import { SessionContext } from '../app/sessionContext.js'
import { createBandosQueryClient } from '../app/queryClient.js'
import { bandKeys, eventKeys } from '../features/bands/queries.js'
import { upcomingAcrossBands, useUpcomingAcrossBands } from '../features/datebook/queries.js'
import { resolveLocalDateTime } from '../features/events/schedule.js'

const CURRENT_USER_ID = 17

const band = (bandId, currentUserRole = 'member') => ({
  bandId, name: `Band ${bandId}`, isActive: true,
  createdAt: 'opaque', currentUserRole, version: 1,
})

const makeSlot = (slotId, invitation = null) => ({
  slotId, templateSlotId: null, instrumentId: 1, instrumentName: 'Guitar',
  label: 'Guitar', position: 0, invitation,
})

const makeInvitation = (invitationId, overrides = {}) => ({
  invitationId, userId: CURRENT_USER_ID, username: 'alex',
  firstName: 'Alex', lastName: 'Rivera', status: 'pending',
  respondedAt: null, ...overrides,
})

const event = (bandId, eventId, changes = {}) => {
  const { invitationStatus = 'pending', invitedUserId = CURRENT_USER_ID, invitationId = eventId * 100, ...rest } = changes
  const hasOwnInvitation = invitationStatus !== null && invitedUserId === CURRENT_USER_ID
  const invitation = invitationStatus === null ? null
    : makeInvitation(invitationId, { userId: invitedUserId, status: invitationStatus })
  const base = {
    eventId, bandId, name: `Event ${eventId}`,
    type: 'rehearsal', date: '2030-01-01', startTime: '12:00', endTime: '13:00', timezone: 'UTC',
    location: 'Studio', description: null, version: 1, hideFromUninvited: false,
    slots: [makeSlot(eventId * 10, invitation)],
    myInvitationId: hasOwnInvitation ? invitationId : null,
    canManage: false, canRespond: hasOwnInvitation,
    createdByUserId: 1, isActive: true, createdAt: 'opaque', updatedAt: 'opaque',
    ...rest,
  }
  const startsAt = rest.startsAt ?? resolveLocalDateTime(base.date, base.startTime, base.timezone)?.toISOString() ?? '2030-01-01T12:00:00.000Z'
  const endsAt = rest.endsAt ?? resolveLocalDateTime(base.date, base.endTime, base.timezone)?.toISOString() ?? '2030-01-01T13:00:00.000Z'
  return { ...base, startsAt, endsAt }
}

const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
const apiError = (code) => Object.assign(new Error(code), { code })
const now = new Date('2030-01-01T10:00:00Z')
let client

function Probe() {
  const result = useUpcomingAcrossBands(now)
  return <div>
    <span data-testid="status">{result.status}</span>
    <span data-testid="events">{result.events.map(({ event: item, invitation }) => `${item.eventId}:${invitation.status}`).join(',')}</span>
    <span data-testid="failed">{result.failedBands.map(({ band: item }) => item.bandId).join(',')}</span>
    <span data-testid="succeeded">{result.succeededBands.map((item) => item.bandId).join(',')}</span>
    {result.failedBands.map(({ band: item, retry }) =>
      <button key={item.bandId} onClick={() => retry()}>Retry {item.bandId}</button>)}
  </div>
}

function mount(request, seed) {
  client = createBandosQueryClient()
  seed?.(client)
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } })
  render(<QueryClientProvider client={client}>
    <MemoryRouter>
      <SessionContext.Provider value={{ status: 'authenticated', user: { userId: CURRENT_USER_ID }, authenticatedRequest: request }}>
        <Probe />
      </SessionContext.Provider>
    </MemoryRouter>
  </QueryClientProvider>)
}

afterEach(() => { cleanup(); client?.clear() })

it('includes only future own Pending/Accepted invitations and sorts by canonical startsAt, bandId, eventId', () => {
  const bands = [band(2, 'leader'), band(1, 'member')]
  const reads = [
    {
      isSuccess: true,
      data: [
        event(2, 5, { date: '2030-01-01', startTime: '09:00', endTime: '10:00', timezone: 'America/Los_Angeles', invitationStatus: 'accepted', canManage: true }),
        event(2, 4, { date: '2030-01-01', startTime: '10:00', endTime: '11:00', timezone: 'UTC', invitationStatus: 'pending' }), // exact start cutoff
        event(2, 1, { date: '2030-01-01', startTime: '11:00', endTime: '12:00', timezone: 'UTC', invitationStatus: 'pending', canManage: true }), // assigned leader
        event(2, 6, { date: '2030-01-01', startTime: '11:30', endTime: '12:30', timezone: 'UTC', invitationStatus: null, canManage: true }), // unassigned leader
        event(2, 7, { date: '2030-01-01', startTime: '11:30', endTime: '12:30', timezone: 'UTC', invitationStatus: 'declined', canManage: true }), // declined leader
        event(2, 8, { date: '2030-01-01', startTime: '11:30', endTime: '12:30', timezone: 'UTC', invitedUserId: 99, myInvitationId: 800 }), // mismatched user identity
      ],
    },
    {
      isSuccess: true,
      data: [
        event(1, 9, { date: '2030-01-01', startTime: '06:00', endTime: '07:00', timezone: 'America/New_York', invitationStatus: 'accepted' }), // 11:00Z tie
        event(1, 2, { date: '2030-01-01', startTime: '11:00', endTime: '12:00', timezone: 'UTC', invitationStatus: 'pending' }), // 11:00Z tie
        event(1, 1, { date: '2030-01-01', startTime: '11:00', endTime: '12:00', timezone: 'UTC', invitationStatus: 'accepted' }), // 11:00Z tie
        event(1, 10, { date: '2030-01-02', startTime: '01:00', endTime: '02:00', timezone: 'Asia/Tokyo', startsAt: '2030-01-01T16:00:00.000Z', endsAt: '2030-01-01T17:00:00.000Z', invitationStatus: 'pending' }), // cross-zone date earlier than LA 09:00 (17:00Z)
        event(1, 11, { date: '2030-01-01', startTime: '14:00', endTime: '15:00', timezone: 'UTC', startsAt: '2030-01-01T09:59:59.000Z', endsAt: '2030-01-01T10:59:59.000Z', invitationStatus: 'accepted' }), // canonical startsAt is past despite local wall time
      ],
    },
  ]

  expect(upcomingAcrossBands(bands, reads, now, CURRENT_USER_ID).map(({ band: item, event: entry, invitation }) =>
    [item.bandId, entry.eventId, invitation.status])).toEqual([
    [1, 1, 'accepted'],
    [1, 2, 'pending'],
    [1, 9, 'accepted'],
    [2, 1, 'pending'],
    [1, 10, 'pending'],
    [2, 5, 'accepted'],
  ])
  expect(upcomingAcrossBands(bands, reads, now, null)).toEqual([])
})

it('starts all band reads together and waits for settlement before exposing results', async () => {
  const first = deferred(), second = deferred()
  const request = vi.fn((path) => path === '/bands' ? Promise.resolve({ bands: [band(1), band(2)] }) :
    path === '/bands/1/events' ? first.promise : second.promise)
  mount(request)
  await waitFor(() => expect(request.mock.calls.filter(([path]) => path.endsWith('/events'))).toHaveLength(2))
  expect(screen.getByTestId('status')).toHaveTextContent('loading')
  await act(async () => first.resolve({ events: [event(1, 1, { invitationStatus: 'pending' })] }))
  expect(screen.getByTestId('status')).toHaveTextContent('loading')
  expect(screen.getByTestId('events')).toBeEmptyDOMElement()
  await act(async () => second.resolve({ events: [event(2, 2, { invitationStatus: 'accepted' })] }))
  expect(await screen.findByTestId('status')).toHaveTextContent('success')
  expect(screen.getByTestId('events')).toHaveTextContent('1:pending,2:accepted')
})

it('hides failed cached events, retries only failed bands, and reflects local mutation invalidations', async () => {
  const responses = new Map([[1, { events: [event(1, 1, { invitationStatus: 'pending' })] }], [2, apiError('TEMPORARY')]])
  const request = vi.fn((path) => path === '/bands' ? Promise.resolve({ bands: [band(1), band(2)] }) :
    responses.get(Number(path.match(/bands\/(\d+)/)[1])) instanceof Error
      ? Promise.reject(responses.get(Number(path.match(/bands\/(\d+)/)[1])))
      : responses.get(Number(path.match(/bands\/(\d+)/)[1])))
  mount(request, (queryClient) => queryClient.setQueryData(eventKeys.list(2), [event(2, 2)]))
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('partial'))
  expect(screen.getByTestId('events')).toHaveTextContent('1:pending')
  expect(screen.getByTestId('failed')).toHaveTextContent('2')

  responses.set(2, { events: [event(2, 3, { invitationStatus: 'accepted' })] })
  const successfulReadCount = request.mock.calls.filter(([path]) => path === '/bands/1/events').length
  await act(async () => screen.getByRole('button', { name: 'Retry 2' }).click())
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('success'))
  expect(screen.getByTestId('events')).toHaveTextContent('1:pending,3:accepted')
  expect(request.mock.calls.filter(([path]) => path === '/bands/1/events')).toHaveLength(successfulReadCount)

  // Decline removes item immediately; acceptance restores it
  act(() => client.setQueryData(eventKeys.list(1), [event(1, 1, { invitationStatus: 'declined' })]))
  await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('3:accepted'))
  act(() => client.setQueryData(eventKeys.list(1), [event(1, 1, { invitationStatus: 'accepted' })]))
  await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('1:accepted,3:accepted'))

  // Replacement/retirement/cancellation removes obsolete entry
  act(() => client.setQueryData(eventKeys.list(1), [event(1, 1, { invitedUserId: 99, invitationStatus: 'pending', myInvitationId: null })]))
  await waitFor(() => expect(screen.getByTestId('events')).toHaveTextContent('3:accepted'))

  // Band removal removes its invitations
  act(() => client.setQueryData(bandKeys.list, [band(1)]))
  await waitFor(() => expect(screen.getByTestId('events')).toBeEmptyDOMElement())
})

it('removes an inaccessible band through shared recovery and distinguishes complete failure', async () => {
  let listed = [band(1), band(2)]
  const request = vi.fn((path) => {
    if (path === '/bands') return Promise.resolve({ bands: listed })
    if (path === '/bands/1/events') {
      listed = [band(2)]
      return Promise.reject(apiError('BAND_NOT_FOUND'))
    }
    return Promise.reject(apiError('TEMPORARY'))
  })
  mount(request)
  await waitFor(() => expect(client.getQueryData(bandKeys.list)?.map((item) => item.bandId)).toEqual([2]))
  expect(client.getQueryData(eventKeys.list(1))).toBeUndefined()
  expect(client.getQueryData(['private', 'band', 1])).toBeNull()
  await waitFor(() => expect(screen.getByTestId('status')).toHaveTextContent('error'))
  expect(screen.getByTestId('failed')).toHaveTextContent('2')
})

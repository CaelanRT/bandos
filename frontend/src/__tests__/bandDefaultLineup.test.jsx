// @vitest-environment jsdom
import { sessionFixture } from './fixtures/session.js'
import '@testing-library/jest-dom/vitest'
import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createMemoryRouter, RouterProvider } from 'react-router-dom'
import { routes } from '../app/routes.jsx'
import { SessionBoundary } from '../app/SessionBoundary.jsx'
import { createBandosQueryClient } from '../app/queryClient.js'
import { bandKeys } from '../features/bands/queries.js'

const user = {
  user_id: 17,
  username: 'alex',
  first_name: 'Alex',
  last_name: 'Rivera',
  email: 'alex@example.com',
  plan: 'free',
  is_active: true,
  version: 1,
  email_verified_at: '2026-10-01T00:00:00.000Z',
  pending_email: null,
  created_at: 'opaque',
}

const leader = {
  userId: 17,
  username: 'alex',
  firstName: 'Alex',
  lastName: 'Rivera',
  role: 'leader',
  instrumentIds: [101, 102],
}

const guitarist = {
  userId: 18,
  username: 'jamie',
  firstName: 'Jamie',
  lastName: 'Chen',
  role: 'member',
  instrumentIds: [101],
}

const drummer = {
  userId: 19,
  username: 'sam',
  firstName: 'Sam',
  lastName: 'Patel',
  role: 'member',
  instrumentIds: [102],
}

const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status = 400, details, headers) =>
  new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status, headers })

const fetchMock = vi.fn()
let band
let clients
let putDefault
let deleteDefault
let patchInstrumentation
let postInstrument
let detailRead
let nextSlotId
let nextInstrumentId

const dialogDescriptors = Object.fromEntries(
  ['showModal', 'close'].map((name) => [name, Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, name)]),
)

function mount(entries = ['/bands/2/settings']) {
  const client = createBandosQueryClient()
  client.setDefaultOptions({ ...client.getDefaultOptions(), queries: { ...client.getDefaultOptions().queries, retryDelay: 0 } })
  clients.push(client)
  const router = createMemoryRouter(routes, { initialEntries: entries, initialIndex: entries.length - 1 })
  render(
    <QueryClientProvider client={client}>
      <SessionBoundary>
        <RouterProvider router={router} />
      </SessionBoundary>
    </QueryClientProvider>,
  )
  return { client, router }
}

const callsFor = (path, method) => fetchMock.mock.calls.filter(([url, options]) => (
  new URL(url).pathname.replace('/api/v1', '') === path && (options?.method ?? 'GET') === method
))

beforeEach(() => {
  clients = []
  nextSlotId = 50
  nextInstrumentId = 200
  band = {
    bandId: 2,
    name: 'Alpha',
    currentUserRole: 'leader',
    version: 5,
    isActive: true,
    createdAt: 'opaque',
    members: [leader, guitarist, drummer],
    instruments: [
      { instrumentId: 101, name: 'Guitar' },
      { instrumentId: 102, name: 'Drums' },
      { instrumentId: 103, name: 'Bass' },
    ],
    instrumentation: [
      { slotId: 11, instrumentId: 101, label: 'Lead Guitar', position: 0 },
      { slotId: 12, instrumentId: 102, label: 'Drums', position: 1 },
    ],
    defaultLineup: null,
  }
  detailRead = () => json({ band })
  putDefault = (body) => {
    band = {
      ...band,
      version: band.version + 1,
      defaultLineup: {
        version: (band.defaultLineup?.version ?? 0) + 1,
        assignments: body.assignments,
        isApplicable: true,
        invalidReasons: [],
      },
    }
    return json({ band })
  }
  deleteDefault = () => {
    band = {
      ...band,
      version: band.version + 1,
      defaultLineup: null,
    }
    return json({ band })
  }
  patchInstrumentation = (body) => {
    const slots = body.slots.map((slot, position) => ({
      slotId: slot.slotId ?? nextSlotId++,
      instrumentId: slot.instrumentId,
      label: slot.label,
      position,
    }))
    const existingAssignments = band.defaultLineup?.assignments ?? []
    const retainedAssignments = existingAssignments.filter((row) => slots.some((slot) => slot.slotId === row.slotId))
    const missingReasons = slots
      .filter((slot) => !retainedAssignments.some((row) => row.slotId === slot.slotId))
      .map((slot) => ({ code: 'MISSING_SLOT', slotId: slot.slotId }))
    band = {
      ...band,
      version: band.version + 1,
      instrumentation: slots,
      defaultLineup: band.defaultLineup
        ? {
            ...band.defaultLineup,
            assignments: retainedAssignments,
            isApplicable: missingReasons.length === 0,
            invalidReasons: missingReasons,
          }
        : null,
    }
    return json({ band })
  }
  postInstrument = (body) => {
    const created = { instrumentId: nextInstrumentId++, name: body.name }
    band = {
      ...band,
      version: band.version + 1,
      instruments: [...band.instruments, created],
    }
    return json({ instrument: created, band }, 201)
  }

  fetchMock.mockReset().mockImplementation(async (url, options = {}) => {
    const path = new URL(url).pathname.replace('/api/v1', '')
    const method = options.method ?? 'GET'
    if (path === '/users/me') return json({ user, session: sessionFixture })
    if (path === '/bands') return json({ bands: [band] })
    if (path === '/bands/2' && method === 'GET') return detailRead()
    if (path === '/bands/2/default-lineup' && method === 'PUT') {
      return putDefault(JSON.parse(options.body), options)
    }
    if (path === '/bands/2/default-lineup' && method === 'DELETE') {
      return deleteDefault(JSON.parse(options.body), options)
    }
    if (path === '/bands/2/instrumentation' && method === 'PATCH') {
      return patchInstrumentation(JSON.parse(options.body), options)
    }
    if (path === '/bands/2/instruments' && method === 'POST') {
      return postInstrument(JSON.parse(options.body), options)
    }
    throw new Error(`Unexpected request ${method} ${path}`)
  })
  vi.stubGlobal('fetch', fetchMock)
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function () { this.setAttribute('open', '') },
  })
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function () { this.removeAttribute('open') },
  })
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

it('shows empty state, filters eligible distinct members, validates incomplete save, and saves without event calls', async () => {
  const { client } = mount()
  const section = (await screen.findByRole('heading', { name: 'Default lineup' })).closest('section')
  const ui = within(section)

  expect(ui.getByText(/No default lineup is saved/i)).toBeInTheDocument()
  expect(ui.queryByRole('button', { name: 'Clear default' })).not.toBeInTheDocument()

  const guitarSelect = ui.getByLabelText(/Lead Guitar/i)
  const drumsSelect = ui.getByLabelText(/Drums/i)

  // Guitar slot offers Alex and Jamie (both eligible for Guitar), not Sam (Drums only).
  expect(within(guitarSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Select a musician',
    'Alex Rivera (@alex)',
    'Jamie Chen (@jamie)',
  ])
  // Drums slot offers Alex and Sam (both eligible for Drums), not Jamie.
  expect(within(drumsSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Select a musician',
    'Alex Rivera (@alex)',
    'Sam Patel (@sam)',
  ])

  // Selecting Alex for Lead Guitar excludes Alex from Drums.
  await userEvent.selectOptions(guitarSelect, '17')
  expect(within(drumsSelect).getAllByRole('option').map((option) => option.textContent)).toEqual([
    'Select a musician',
    'Sam Patel (@sam)',
  ])

  // Incomplete save is blocked locally and focuses the missing slot.
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  expect(ui.getByText('Select an eligible musician for this slot.')).toBeInTheDocument()
  expect(drumsSelect).toHaveFocus()
  expect(callsFor('/bands/2/default-lineup', 'PUT')).toHaveLength(0)

  // Complete selection and save.
  await userEvent.selectOptions(drumsSelect, '19')
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  await ui.findByText('Default lineup saved.')

  const puts = callsFor('/bands/2/default-lineup', 'PUT')
  expect(puts).toHaveLength(1)
  expect(JSON.parse(puts[0][1].body)).toEqual({
    expectedVersion: 5,
    assignments: [
      { slotId: 11, userId: 17 },
      { slotId: 12, userId: 19 },
    ],
  })
  expect(new Headers(puts[0][1].headers).get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
  expect(client.getQueryData(bandKeys.detail(2)).version).toBe(6)
  expect(client.getQueryData(bandKeys.detail(2)).defaultLineup).toEqual({
    version: 1,
    assignments: [
      { slotId: 11, userId: 17 },
      { slotId: 12, userId: 19 },
    ],
    isApplicable: true,
    invalidReasons: [],
  })
  expect(ui.getByText(/Ready to apply/i)).toBeInTheDocument()
  expect(ui.getByRole('button', { name: 'Save default lineup' })).toBeDisabled()
  expect(ui.getByRole('button', { name: 'Clear default' })).toBeEnabled()

  // No event or invitation calls are made.
  expect(fetchMock.mock.calls.some(([url]) => /\/events|\/invitations/.test(url))).toBe(false)
})

it('uses band.version rather than defaultLineup.version for PUT and DELETE clear, and consumes {band}', async () => {
  band = {
    ...band,
    version: 9,
    defaultLineup: {
      version: 2,
      assignments: [
        { slotId: 11, userId: 18 },
        { slotId: 12, userId: 19 },
      ],
      isApplicable: true,
      invalidReasons: [],
    },
  }

  const { client } = mount()
  const section = (await screen.findByRole('heading', { name: 'Default lineup' })).closest('section')
  const ui = within(section)

  await userEvent.selectOptions(ui.getByLabelText(/Lead Guitar/i), '17')
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  await ui.findByText('Default lineup saved.')

  const puts = callsFor('/bands/2/default-lineup', 'PUT')
  expect(puts).toHaveLength(1)
  expect(JSON.parse(puts[0][1].body).expectedVersion).toBe(9)
  expect(client.getQueryData(bandKeys.detail(2)).version).toBe(10)
  expect(client.getQueryData(bandKeys.detail(2)).defaultLineup.version).toBe(3)

  await userEvent.click(ui.getByRole('button', { name: 'Clear default' }))
  await ui.findByText('Default lineup cleared.')

  const deletes = callsFor('/bands/2/default-lineup', 'DELETE')
  expect(deletes).toHaveLength(1)
  expect(JSON.parse(deletes[0][1].body)).toEqual({ expectedVersion: 10 })
  expect(new Headers(deletes[0][1].headers).get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
  expect(client.getQueryData(bandKeys.detail(2)).version).toBe(11)
  expect(client.getQueryData(bandKeys.detail(2)).defaultLineup).toBeNull()
  expect(ui.getByText(/No default lineup is saved/i)).toBeInTheDocument()
  expect(ui.queryByRole('button', { name: 'Clear default' })).not.toBeInTheDocument()
})

it('displays MISSING_SLOT, MEMBER_UNAVAILABLE and INSTRUMENT_INELIGIBLE reasons, preserves invalid choices, and supports repair', async () => {
  band = {
    ...band,
    version: 7,
    members: [
      leader,
      { ...guitarist, instrumentIds: [] }, // Jamie is no longer eligible for Guitar
      drummer,
      { userId: 20, username: 'morgan', firstName: 'Morgan', lastName: 'Lee', role: 'member', instrumentIds: [103] },
    ],
    instrumentation: [
      { slotId: 11, instrumentId: 101, label: 'Lead Guitar', position: 0 },
      { slotId: 12, instrumentId: 102, label: 'Drums', position: 1 },
      { slotId: 13, instrumentId: 103, label: 'Bass', position: 2 },
    ],
    defaultLineup: {
      version: 3,
      assignments: [
        { slotId: 11, userId: 18 }, // INSTRUMENT_INELIGIBLE
        { slotId: 12, userId: 99 }, // MEMBER_UNAVAILABLE
      ],
      isApplicable: false,
      invalidReasons: [
        { code: 'INSTRUMENT_INELIGIBLE', slotId: 11, userId: 18 },
        { code: 'MEMBER_UNAVAILABLE', slotId: 12, userId: 99 },
        { code: 'MISSING_SLOT', slotId: 13 },
      ],
    },
  }

  mount()
  const section = (await screen.findByRole('heading', { name: 'Default lineup' })).closest('section')
  const ui = within(section)

  expect(ui.getByText(/Needs repair \(not applicable\)/i)).toBeInTheDocument()
  expect(ui.getByText(/Lead Guitar: Jamie Chen \(@jamie\) is no longer eligible for Guitar/i)).toBeInTheDocument()
  expect(ui.getByText(/Drums: Unavailable member \(User #99\) is no longer an active band member/i)).toBeInTheDocument()
  expect(ui.getByText(/Bass: no musician assigned/i)).toBeInTheDocument()

  const guitarSelect = ui.getByLabelText(/Lead Guitar/i)
  const drumsSelect = ui.getByLabelText(/Drums/i)
  const bassSelect = ui.getByLabelText(/Bass/i)

  // Invalid choices are preserved in the selects for repair.
  expect(guitarSelect).toHaveValue('18')
  expect(drumsSelect).toHaveValue('99')
  expect(bassSelect).toHaveValue('')

  // Saving before repair is blocked locally.
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  expect(callsFor('/bands/2/default-lineup', 'PUT')).toHaveLength(0)
  expect(guitarSelect).toHaveFocus()

  // Repair all three slots and save.
  await userEvent.selectOptions(guitarSelect, '17')
  await userEvent.selectOptions(drumsSelect, '19')
  await userEvent.selectOptions(bassSelect, '20')
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  await ui.findByText('Default lineup saved.')

  expect(callsFor('/bands/2/default-lineup', 'PUT')).toHaveLength(1)
  expect(ui.getByText(/Ready to apply/i)).toBeInTheDocument()
})

it('updates default applicability from authoritative instrumentation response without silently replacing musicians', async () => {
  band = {
    ...band,
    version: 6,
    defaultLineup: {
      version: 1,
      assignments: [
        { slotId: 11, userId: 18 },
        { slotId: 12, userId: 19 },
      ],
      isApplicable: true,
      invalidReasons: [],
    },
  }

  mount()
  const instrumentationSection = (await screen.findByRole('heading', { name: 'Instrumentation' })).closest('section')
  const defaultSection = screen.getByRole('heading', { name: 'Default lineup' }).closest('section')
  const instUi = within(instrumentationSection)
  const defUi = within(defaultSection)

  expect(defUi.getByText(/Ready to apply/i)).toBeInTheDocument()

  // Add a third slot in Instrumentation and save.
  await userEvent.click(instUi.getByRole('button', { name: 'Add slot' }))
  await userEvent.selectOptions(instUi.getByLabelText('Slot 3 instrument'), '103')
  await userEvent.click(instUi.getByRole('button', { name: 'Save instrumentation' }))
  await instUi.findByText('Instrumentation saved.')

  // Default lineup reflects the authoritative response: old slots keep Jamie and Sam, new Bass slot is missing.
  expect(defUi.getByText(/Needs repair \(not applicable\)/i)).toBeInTheDocument()
  expect(defUi.getByLabelText(/Lead Guitar/i)).toHaveValue('18')
  expect(defUi.getByLabelText(/Drums/i)).toHaveValue('19')
  expect(defUi.getByLabelText(/Bass/i)).toHaveValue('')
})

it('retains local edits on DEFAULT_LINEUP_INVALID and STALE_VERSION until explicit reload', async () => {
  mount()
  const section = (await screen.findByRole('heading', { name: 'Default lineup' })).closest('section')
  const ui = within(section)

  await userEvent.selectOptions(ui.getByLabelText(/Lead Guitar/i), '18')
  await userEvent.selectOptions(ui.getByLabelText(/Drums/i), '19')

  // First attempt fails with server DEFAULT_LINEUP_INVALID reason array.
  putDefault = () => failure('DEFAULT_LINEUP_INVALID', 409, [
    { code: 'INSTRUMENT_INELIGIBLE', slotId: 11, userId: 18 },
  ])
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  await ui.findByText(/Default lineup could not be saved/i)
  expect(ui.getByLabelText(/Lead Guitar/i)).toHaveValue('18')
  expect(ui.getByLabelText(/Drums/i)).toHaveValue('19')

  // Second attempt fails with STALE_VERSION; edits are preserved until explicit reload.
  putDefault = () => failure('STALE_VERSION', 409)
  await userEvent.selectOptions(ui.getByLabelText(/Lead Guitar/i), '17')
  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  await ui.findByText(/This record changed since you loaded it/i)
  expect(ui.getByLabelText(/Lead Guitar/i)).toHaveValue('17')

  band = {
    ...band,
    version: 8,
    defaultLineup: {
      version: 1,
      assignments: [
        { slotId: 11, userId: 18 },
        { slotId: 12, userId: 19 },
      ],
      isApplicable: true,
      invalidReasons: [],
    },
  }
  await userEvent.click(ui.getByRole('button', { name: 'Reload latest' }))
  await userEvent.click(ui.getByRole('button', { name: 'Discard changes and reload' }))
  await ui.findByText('Latest default lineup loaded.')
  expect(ui.getByLabelText(/Lead Guitar/i)).toHaveValue('18')
  expect(ui.getByLabelText(/Drums/i)).toHaveValue('19')
})

it('retries uncertain default-lineup save with the exact frozen body and Idempotency-Key', async () => {
  mount()
  const section = (await screen.findByRole('heading', { name: 'Default lineup' })).closest('section')
  const ui = within(section)

  await userEvent.selectOptions(ui.getByLabelText(/Lead Guitar/i), '17')
  await userEvent.selectOptions(ui.getByLabelText(/Drums/i), '19')

  let attempt = 0
  const originalPut = putDefault
  putDefault = (body, options) => {
    attempt += 1
    if (attempt === 1) throw new TypeError('Network lost')
    return originalPut(body, options)
  }

  await userEvent.click(ui.getByRole('button', { name: 'Save default lineup' }))
  await ui.findByText(/We couldn’t confirm the save/i)
  await userEvent.click(ui.getByRole('button', { name: 'Retry same request' }))
  await ui.findByText('Default lineup saved.')

  const puts = callsFor('/bands/2/default-lineup', 'PUT')
  expect(puts).toHaveLength(2)
  expect(new Headers(puts[0][1].headers).get('Idempotency-Key')).toBe(
    new Headers(puts[1][1].headers).get('Idempotency-Key'),
  )
  expect(puts[0][1].body).toBe(puts[1][1].body)
})

it('does not implicitly alter template or default assignments when adding a custom instrument in Settings', async () => {
  band = {
    ...band,
    version: 5,
    defaultLineup: {
      version: 1,
      assignments: [
        { slotId: 11, userId: 18 },
        { slotId: 12, userId: 19 },
      ],
      isApplicable: true,
      invalidReasons: [],
    },
  }

  mount()
  const instrumentationSection = (await screen.findByRole('heading', { name: 'Instrumentation' })).closest('section')
  const defaultSection = screen.getByRole('heading', { name: 'Default lineup' }).closest('section')
  const instUi = within(instrumentationSection)
  const defUi = within(defaultSection)

  await userEvent.click(instUi.getByRole('button', { name: 'Add custom instrument for slot 1' }))
  const dialog = screen.getByRole('dialog')
  await userEvent.type(within(dialog).getByLabelText('Custom instrument name'), 'Synth')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))
  await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument())

  // Default lineup assignments are untouched and band.version (6) is adopted for subsequent default writes.
  expect(defUi.getByLabelText(/Lead Guitar/i)).toHaveValue('18')
  expect(defUi.getByLabelText(/Drums/i)).toHaveValue('19')
  await userEvent.selectOptions(defUi.getByLabelText(/Lead Guitar/i), '17')
  await userEvent.click(defUi.getByRole('button', { name: 'Save default lineup' }))
  await defUi.findByText('Default lineup saved.')

  const puts = callsFor('/bands/2/default-lineup', 'PUT')
  expect(JSON.parse(puts[0][1].body).expectedVersion).toBe(6)
})

it('hides default-lineup controls from ordinary members and handles long names with keyboard-accessible selects', async () => {
  band = {
    ...band,
    currentUserRole: 'member',
  }
  const { router } = mount()
  await screen.findByText('Only band leaders can access Settings.')
  expect(router.state.location.pathname).toBe('/bands/2')
  expect(screen.queryByRole('heading', { name: 'Default lineup' })).not.toBeInTheDocument()
  cleanup()

  band = {
    ...band,
    currentUserRole: 'leader',
    members: [
      {
        ...leader,
        firstName: 'Alexandria-Bartholomew-VeryLongFirstName',
        lastName: 'Rivera-Montague-ExtraordinaryLastName',
        username: 'alex_very_long_username_for_smoke',
      },
    ],
    instruments: [
      { instrumentId: 101, name: 'Twelve-String Acoustic Electric Guitar With Custom Resonator' },
    ],
    instrumentation: [
      { slotId: 11, instrumentId: 101, label: 'Primary Acoustic Twelve-String Lead Guitar Position', position: 0 },
    ],
    defaultLineup: null,
  }
  mount()
  const section = (await screen.findByRole('heading', { name: 'Default lineup' })).closest('section')
  const select = within(section).getByLabelText(/Primary Acoustic Twelve-String Lead Guitar Position/i)
  select.focus()
  expect(select).toHaveFocus()
  await userEvent.selectOptions(select, '17')
  expect(select).toHaveValue('17')
})

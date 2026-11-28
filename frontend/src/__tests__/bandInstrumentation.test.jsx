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

const json = (data, status = 200) => new Response(JSON.stringify({ data }), { status })
const failure = (code, status = 400, details, headers) =>
  new Response(JSON.stringify({ error: { code, message: 'Failed', details } }), { status, headers })

const fetchMock = vi.fn()
let band
let clients
let patchInstrumentation
let postInstrument
let detailRead
let nextInstrumentId
let nextSlotId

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
  nextInstrumentId = 200
  nextSlotId = 50
  band = {
    bandId: 2,
    name: 'Alpha',
    currentUserRole: 'leader',
    version: 3,
    isActive: true,
    createdAt: 'opaque',
    members: [leader],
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
  patchInstrumentation = (body) => {
    const slots = body.slots.map((slot, position) => ({
      slotId: slot.slotId ?? nextSlotId++,
      instrumentId: slot.instrumentId,
      label: slot.label,
      position,
    }))
    band = { ...band, version: band.version + 1, instrumentation: slots }
    return json({ band })
  }
  postInstrument = (body) => {
    const existing = band.instruments.find((item) => item.name.toLowerCase() === body.name.toLowerCase())
    if (existing) {
      return json({ instrument: existing, band }, 201)
    }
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

it('edits ordered slots with retained slotIds, omits slotId and clientKey for new rows, and explains snapshot preservation', async () => {
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })
  expect(screen.getByText(/Existing event and poll snapshots stay unchanged/i)).toBeInTheDocument()
  expect(screen.getByText(/affect whether a saved default lineup applies/i)).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Save instrumentation' })).toBeDisabled()

  // Move slot 2 up so slot 12 is now first and slot 11 is second.
  await userEvent.click(screen.getByRole('button', { name: 'Move slot 2 up' }))
  // Add a new 3rd slot with Bass.
  await userEvent.click(screen.getByRole('button', { name: 'Add slot' }))
  const slot3Select = screen.getByLabelText('Slot 3 instrument')
  expect(slot3Select).toHaveFocus()
  await userEvent.selectOptions(slot3Select, '103')
  expect(screen.getByLabelText('Slot 3 label')).toHaveValue('Bass')
  fireEvent.change(screen.getByLabelText('Slot 3 label'), { target: { value: '  Upright Bass  ' } })

  await userEvent.click(screen.getByRole('button', { name: 'Save instrumentation' }))
  await screen.findByText('Instrumentation saved.')

  const writes = callsFor('/bands/2/instrumentation', 'PATCH')
  expect(writes).toHaveLength(1)
  expect(writes[0][1].headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
  expect(JSON.parse(writes[0][1].body)).toEqual({
    expectedVersion: 3,
    slots: [
      { slotId: 12, instrumentId: 102, label: 'Drums' },
      { slotId: 11, instrumentId: 101, label: 'Lead Guitar' },
      { instrumentId: 103, label: 'Upright Bass' },
    ],
  })
  expect(JSON.parse(writes[0][1].body).slots[2]).not.toHaveProperty('slotId')
  expect(JSON.parse(writes[0][1].body).slots[2]).not.toHaveProperty('clientKey')
  expect(screen.getByRole('button', { name: 'Save instrumentation' })).toBeDisabled()
})

it('enforces 1-50 slot bounds on Settings instrumentation', async () => {
  band = {
    ...band,
    instrumentation: Array.from({ length: 49 }, (_, index) => ({
      slotId: index + 1,
      instrumentId: 101,
      label: `Guitar ${index + 1}`,
      position: index,
    })),
  }
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })
  const addButton = screen.getByRole('button', { name: 'Add slot' })
  expect(addButton).toBeEnabled()
  await userEvent.click(addButton)
  expect(screen.getByText(/Maximum of 50 instrument slots reached/i)).toBeInTheDocument()
  expect(addButton).toBeDisabled()
})

it('confirms default-invalidating slot removals and restores focus on cancel', async () => {
  band = {
    ...band,
    defaultLineup: {
      version: 1,
      assignments: [
        { slotId: 11, userId: 17 },
      ],
      isApplicable: false,
      invalidReasons: [{ code: 'MISSING_SLOT', slotId: 12 }],
    },
  }
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  // Removing slot 11 (in defaultLineup) opens confirmation dialog.
  const removeSlot1 = screen.getByRole('button', { name: 'Remove slot 1' })
  await userEvent.click(removeSlot1)
  const dialog = await screen.findByRole('dialog', { name: 'Remove Lead Guitar?' })
  expect(within(dialog).getByText(/invalidate the default lineup/i)).toBeInTheDocument()
  const cancelBtn = within(dialog).getByRole('button', { name: 'Cancel' })
  expect(cancelBtn).toHaveFocus()

  // Cancelling closes the dialog, keeps the slot, and restores focus to the Remove trigger.
  await userEvent.click(cancelBtn)
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(removeSlot1).toHaveFocus()
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Lead Guitar')

  // Confirming removes the slot from the local draft.
  await userEvent.click(removeSlot1)
  const confirmDialog = await screen.findByRole('dialog', { name: 'Remove Lead Guitar?' })
  await userEvent.click(within(confirmDialog).getByRole('button', { name: 'Remove slot' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Drums')
  expect(screen.getByLabelText('Slot 1 instrument')).toHaveFocus()
  expect(screen.getByRole('button', { name: 'Remove slot 1' })).toBeDisabled()
})

it('saves an inline custom instrument, preserves outer draft, adopts new band version, and retains catalog after outer cancel', async () => {
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  // Edit slot 1 label first (outer unsaved draft).
  fireEvent.change(screen.getByLabelText('Slot 1 label'), { target: { value: 'Acoustic Lead' } })

  // Add a custom instrument for slot 2.
  const customTrigger = screen.getByRole('button', { name: 'Add custom instrument for slot 2' })
  await userEvent.click(customTrigger)
  const dialog = await screen.findByRole('dialog', { name: 'Add custom instrument' })
  expect(within(dialog).getByText(/saved to this band’s catalog immediately/i)).toBeInTheDocument()
  const nameInput = within(dialog).getByLabelText('Custom instrument name')
  expect(nameInput).toHaveFocus()

  await userEvent.type(nameInput, '  Mandolin  ')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))

  await screen.findByText(/Added “Mandolin” to the band catalog and selected it/i)
  expect(screen.getByText(/already saved and will remain available even if you cancel/i)).toBeInTheDocument()
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(customTrigger).toHaveFocus()

  // Verify exact POST /bands/2/instruments request with expectedVersion and Idempotency-Key.
  const catalogCalls = callsFor('/bands/2/instruments', 'POST')
  expect(catalogCalls).toHaveLength(1)
  expect(catalogCalls[0][1].headers.get('Idempotency-Key')).toMatch(/^[0-9a-f-]{36}$/i)
  expect(JSON.parse(catalogCalls[0][1].body)).toEqual({ name: 'Mandolin', expectedVersion: 3 })

  // Outer draft preserved and new instrument selected on slot 2.
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Acoustic Lead')
  expect(screen.getByLabelText('Slot 2 instrument')).toHaveValue('200')

  // Outer Cancel discards unsaved instrumentation edits, but Mandolin remains in the band catalog.
  await userEvent.click(screen.getByRole('button', { name: 'Cancel instrumentation' }))
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Lead Guitar')
  expect(screen.getByLabelText('Slot 2 instrument')).toHaveValue('102')
  expect(within(screen.getByLabelText('Slot 2 instrument')).getByRole('option', { name: 'Mandolin' })).toBeInTheDocument()

  // Subsequent instrumentation save uses the updated band version (4).
  await userEvent.selectOptions(screen.getByLabelText('Slot 2 instrument'), '200')
  await userEvent.click(screen.getByRole('button', { name: 'Save instrumentation' }))
  await screen.findByText('Instrumentation saved.')
  const patchCalls = callsFor('/bands/2/instrumentation', 'PATCH')
  expect(patchCalls).toHaveLength(1)
  expect(JSON.parse(patchCalls[0][1].body).expectedVersion).toBe(4)
})

it('adopts returned band version for outer instrumentation save without cancelling, and reuses normalized duplicate names', async () => {
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  // Edit outer draft first.
  fireEvent.change(screen.getByLabelText('Slot 1 label'), { target: { value: 'Rhythm' } })

  // Add duplicate normalized name ("  guitar  ") on slot 2 -> reuses existing Guitar (101), version stays 3.
  await userEvent.click(screen.getByRole('button', { name: 'Add custom instrument for slot 2' }))
  let dialog = await screen.findByRole('dialog', { name: 'Add custom instrument' })
  await userEvent.type(within(dialog).getByLabelText('Custom instrument name'), '  guitar  ')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))
  await screen.findByText(/“Guitar” is already in the band catalog and has been selected/i)
  expect(screen.getByLabelText('Slot 2 instrument')).toHaveValue('101')
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Rhythm')

  // Add brand-new custom instrument "Synth" -> band version advances 3 -> 4.
  await userEvent.click(screen.getByRole('button', { name: 'Add custom instrument for slot 2' }))
  dialog = await screen.findByRole('dialog', { name: 'Add custom instrument' })
  await userEvent.type(within(dialog).getByLabelText('Custom instrument name'), 'Synth')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))
  await screen.findByText(/Added “Synth” to the band catalog/i)
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Rhythm')
  expect(screen.getByLabelText('Slot 2 instrument')).toHaveValue('200')

  // Save outer instrumentation directly — must send expectedVersion: 4 (adopted from inline custom save).
  await userEvent.click(screen.getByRole('button', { name: 'Save instrumentation' }))
  await screen.findByText('Instrumentation saved.')
  const patchCalls = callsFor('/bands/2/instrumentation', 'PATCH')
  expect(patchCalls).toHaveLength(1)
  expect(JSON.parse(patchCalls[0][1].body)).toEqual({
    expectedVersion: 4,
    slots: [
      { slotId: 11, instrumentId: 101, label: 'Rhythm' },
      { slotId: 12, instrumentId: 200, label: 'Drums' },
    ],
  })
})

it('preserves entered custom name and outer draft on catalog failure and restores focus on cancel', async () => {
  postInstrument = () => failure('VALIDATION_ERROR', 400, [{ field: 'name', message: 'Invalid custom instrument.' }])
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  fireEvent.change(screen.getByLabelText('Slot 1 label'), { target: { value: 'Edited Lead' } })
  const trigger = screen.getByRole('button', { name: 'Add custom instrument for slot 1' })
  await userEvent.click(trigger)
  const dialog = await screen.findByRole('dialog', { name: 'Add custom instrument' })
  const nameInput = within(dialog).getByLabelText('Custom instrument name')
  await userEvent.type(nameInput, 'BadName')
  await userEvent.click(within(dialog).getByRole('button', { name: 'Save instrument' }))

  expect(await within(dialog).findByText('Invalid custom instrument.')).toBeInTheDocument()
  expect(nameInput).toHaveValue('BadName')
  expect(nameInput).toHaveFocus()

  await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
  expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
  expect(trigger).toHaveFocus()
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Edited Lead')
})

it('does not auto-rebase over another actor’s changes and requires explicit stale reload', async () => {
  const { client } = mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  fireEvent.change(screen.getByLabelText('Slot 1 label'), { target: { value: 'My Draft' } })
  // Another actor updates the band on the server to version 4.
  band = {
    ...band,
    version: 4,
    instrumentation: [
      { slotId: 11, instrumentId: 101, label: 'Server Lead', position: 0 },
      { slotId: 12, instrumentId: 102, label: 'Drums', position: 1 },
    ],
  }
  await act(() => client.invalidateQueries({ queryKey: bandKeys.detail(2) }))
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('My Draft')

  patchInstrumentation = () => failure('STALE_VERSION', 409)
  await userEvent.click(screen.getByRole('button', { name: 'Save instrumentation' }))

  const patchCalls = callsFor('/bands/2/instrumentation', 'PATCH')
  expect(patchCalls).toHaveLength(1)
  expect(JSON.parse(patchCalls[0][1].body).expectedVersion).toBe(3)

  await userEvent.click(await screen.findByRole('button', { name: 'Reload latest' }))
  await userEvent.click(screen.getByRole('button', { name: 'Discard changes and reload' }))
  await waitFor(() => expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Server Lead'))
})

it('maps dotted row validation errors to the affected slot inputs and focuses the first invalid field', async () => {
  patchInstrumentation = () => failure('VALIDATION_ERROR', 400, [
    { field: 'slots.1.label', message: 'Duplicate slot label rejected.' },
    { field: 'slots.0.instrumentId', message: 'Instrument does not belong to this band.' },
  ])
  mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  fireEvent.change(screen.getByLabelText('Slot 2 label'), { target: { value: 'Changed' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save instrumentation' }))

  expect(await screen.findByText('Duplicate slot label rejected.')).toBeInTheDocument()
  expect(screen.getByText('Instrument does not belong to this band.')).toBeInTheDocument()
  expect(screen.getByLabelText('Slot 2 label')).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByLabelText('Slot 1 instrument')).toHaveAttribute('aria-invalid', 'true')
  expect(screen.getByLabelText('Slot 2 label')).toHaveFocus()
})

it('removes instrumentation and custom catalog controls when leader role is lost', async () => {
  patchInstrumentation = () => {
    band = { ...band, currentUserRole: 'member' }
    return failure('LEADER_REQUIRED', 403)
  }
  const { router } = mount()
  await screen.findByRole('heading', { name: 'Instrumentation' })

  fireEvent.change(screen.getByLabelText('Slot 1 label'), { target: { value: 'Inaccessible Draft' } })
  await userEvent.click(screen.getByRole('button', { name: 'Save instrumentation' }))

  await screen.findByText('Only band leaders can access Settings.')
  expect(router.state.location.pathname).toBe('/bands/2')
  expect(screen.queryByRole('heading', { name: 'Instrumentation' })).not.toBeInTheDocument()
  expect(screen.queryByRole('button', { name: /Add custom instrument/i })).not.toBeInTheDocument()
})

it('protects unsaved instrumentation edits when navigating away', async () => {
  const { router } = mount(['/bands/2', '/bands/2/settings'])
  await screen.findByRole('heading', { name: 'Instrumentation' })

  fireEvent.change(screen.getByLabelText('Slot 1 label'), { target: { value: 'Unsaved Label' } })
  await userEvent.click(screen.getByRole('link', { name: 'Schedule' }))
  expect(await screen.findByRole('button', { name: 'Keep editing' })).toHaveFocus()

  await userEvent.click(screen.getByRole('button', { name: 'Keep editing' }))
  expect(router.state.location.pathname).toBe('/bands/2/settings')
  expect(screen.getByLabelText('Slot 1 label')).toHaveValue('Unsaved Label')
})

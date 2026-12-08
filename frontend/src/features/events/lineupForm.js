import { composeValidators, maxLength, required } from '../../utils/validation.js'
import { createUuid } from '../../utils/uuid.js'
import { sortMembers } from '../bands/api.js'

export const MAX_LINEUP_SLOTS = 50

const validateSlotLabel = composeValidators(required('Enter a slot label.'), maxLength(50))

export function createTemplateLineupSlots(instrumentation) {
  return [...(instrumentation ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((slot) => {
      const clientKey = createUuid()
      return {
        key: clientKey,
        slotId: null,
        clientKey,
        templateSlotId: slot.slotId,
        instrumentId: String(slot.instrumentId),
        originalInstrumentId: null,
        instrumentName: null,
        label: slot.label,
        labelEdited: true,
        userId: '',
        issuedInvitation: null,
      }
    })
}

export function createEventLineupSlots(eventSlots) {
  return [...(eventSlots ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((slot) => ({
      key: `slot-${slot.slotId}`,
      slotId: slot.slotId,
      clientKey: null,
      templateSlotId: slot.templateSlotId ?? null,
      instrumentId: String(slot.instrumentId),
      originalInstrumentId: String(slot.instrumentId),
      instrumentName: slot.instrumentName,
      label: slot.label,
      labelEdited: true,
      userId: slot.invitation ? String(slot.invitation.userId) : '',
      issuedInvitation: slot.invitation ? { ...slot.invitation } : null,
    }))
}

export function createEmptyLineupSlot() {
  const clientKey = createUuid()
  return {
    key: clientKey,
    slotId: null,
    clientKey,
    templateSlotId: null,
    instrumentId: '',
    originalInstrumentId: null,
    instrumentName: null,
    label: '',
    labelEdited: false,
    userId: '',
    issuedInvitation: null,
  }
}

export function suggestLineupLabel(slots, targetKey, instrumentId, instrumentName) {
  const others = slots.filter((slot) => slot.key !== targetKey)
  const hasSameInstrument = others.some((slot) => slot.instrumentId === instrumentId)
  if (!hasSameInstrument) return instrumentName
  const usedLabels = new Set(others.map((slot) => slot.label.trim().toLowerCase()))
  let number = 2
  while (usedLabels.has(`${instrumentName} ${number}`.toLowerCase())) number += 1
  const suggested = `${instrumentName} ${number}`
  return suggested.length <= 50 ? suggested : instrumentName.slice(0, 50)
}

export function eligibleMembersForSlot(members, slots, slot) {
  const instrumentId = Number(slot.instrumentId)
  if (!slot.instrumentId || !Number.isSafeInteger(instrumentId) || instrumentId <= 0) return []
  const usedByOthers = new Set(
    slots
      .filter((other) => other.key !== slot.key && other.userId)
      .map((other) => Number(other.userId)),
  )
  return sortMembers(members ?? []).filter((member) =>
    (member.instrumentIds ?? []).includes(instrumentId) && !usedByOthers.has(member.userId),
  )
}

export function hasSelectedMusicians(slots) {
  return slots.some((slot) => Boolean(slot.userId))
}

export function applyDefaultLineupToSlots(slots, defaultLineup, members) {
  if (!defaultLineup?.isApplicable) return slots
  const assignmentsByTemplateSlot = new Map(
    (defaultLineup.assignments ?? []).map((row) => [row.slotId, row.userId]),
  )
  const memberMap = new Map((members ?? []).map((member) => [member.userId, member]))
  const usedUsers = new Set()

  return slots.map((slot) => {
    if (slot.templateSlotId === null || slot.templateSlotId === undefined) {
      return { ...slot, userId: '' }
    }
    const defaultUserId = assignmentsByTemplateSlot.get(slot.templateSlotId)
    const instrumentId = Number(slot.instrumentId)
    const member = defaultUserId ? memberMap.get(defaultUserId) : null
    if (
      member &&
      Number.isSafeInteger(instrumentId) &&
      instrumentId > 0 &&
      (member.instrumentIds ?? []).includes(instrumentId) &&
      !usedUsers.has(defaultUserId)
    ) {
      usedUsers.add(defaultUserId)
      return { ...slot, userId: String(defaultUserId) }
    }
    return { ...slot, userId: '' }
  })
}

export function isRetainedAssignment(slot) {
  return Boolean(
    slot.slotId !== null &&
    slot.slotId !== undefined &&
    slot.issuedInvitation &&
    slot.userId === String(slot.issuedInvitation.userId) &&
    slot.instrumentId === slot.originalInstrumentId,
  )
}

export function isGrandfatheredAssignment(slot, members) {
  if (!isRetainedAssignment(slot)) return false
  const instrumentId = Number(slot.instrumentId)
  const member = (members ?? []).find((item) => item.userId === slot.issuedInvitation.userId)
  return Boolean(member && !(member.instrumentIds ?? []).includes(instrumentId))
}

export function grandfatheredMemberForSlot(members, slots, slot) {
  if (
    slot.slotId === null ||
    slot.slotId === undefined ||
    !slot.issuedInvitation ||
    slot.instrumentId !== slot.originalInstrumentId
  ) {
    return null
  }
  const instrumentId = Number(slot.instrumentId)
  if (!Number.isSafeInteger(instrumentId) || instrumentId <= 0) return null
  const member = (members ?? []).find((item) => item.userId === slot.issuedInvitation.userId)
  if (!member || (member.instrumentIds ?? []).includes(instrumentId)) return null
  const usedByOther = slots.some((other) => other.key !== slot.key && Number(other.userId) === member.userId)
  return usedByOther ? null : member
}

export function formatInvitationStatus(status) {
  if (status === 'accepted') return 'Accepted'
  if (status === 'declined') return 'Declined'
  return 'Pending'
}

function personLabel(person) {
  return `${person.firstName} ${person.lastName} (@${person.username})`
}

export function describeSlotPendingChange(slot, members, instruments) {
  const memberMap = new Map((members ?? []).map((member) => [member.userId, member]))
  const instrumentMap = new Map((instruments ?? []).map((instrument) => [instrument.instrumentId, instrument]))
  const issued = slot.issuedInvitation

  if (issued) {
    const issuedName = personLabel(issued)
    const issuedStatus = formatInvitationStatus(issued.status)
    if (!slot.userId) {
      return `Pending removal: will retire ${issuedName}’s issued invitation (${issuedStatus}) and send a removal notice on save.`
    }
    if (slot.userId !== String(issued.userId)) {
      const selected = memberMap.get(Number(slot.userId))
      const selectedName = selected ? personLabel(selected) : 'the selected musician'
      return `Pending replacement: will retire ${issuedName}’s issued invitation (${issuedStatus}) and send a new Pending invitation to ${selectedName} on save.`
    }
    if (slot.instrumentId !== slot.originalInstrumentId) {
      const instrument = instrumentMap.get(Number(slot.instrumentId))
      return `Pending instrument change: will retire ${issuedName}’s issued invitation (${issuedStatus}) and send a new Pending invitation for ${instrument?.name ?? 'the selected instrument'} on save.`
    }
    return null
  }

  if (slot.userId) {
    const selected = memberMap.get(Number(slot.userId))
    const selectedName = selected ? personLabel(selected) : 'the selected musician'
    return `Pending invitation: will send a new Pending invitation to ${selectedName} on save.`
  }
  if (slot.slotId === null) {
    return 'New empty slot: will be added on save.'
  }
  return null
}

export function summarizeLineupChanges(slots, baselineSlots, members, instruments) {
  const currentIds = new Set(slots.filter((slot) => slot.slotId !== null).map((slot) => slot.slotId))
  const baselineById = new Map((baselineSlots ?? []).filter((slot) => slot.slotId !== null).map((slot) => [slot.slotId, slot]))
  const changes = []

  for (const base of baselineSlots ?? []) {
    if (base.slotId === null || currentIds.has(base.slotId)) continue
    if (base.issuedInvitation) {
      changes.push(`Remove slot “${base.label}”: retires ${personLabel(base.issuedInvitation)}’s issued invitation (${formatInvitationStatus(base.issuedInvitation.status)}) and sends a removal notice on save.`)
    } else {
      changes.push(`Remove empty slot “${base.label}” on save.`)
    }
  }

  for (const slot of slots) {
    const slotChange = describeSlotPendingChange(slot, members, instruments)
    if (slotChange) {
      const label = slot.label.trim() || 'New slot'
      changes.push(`${label}: ${slotChange}`)
      continue
    }
    if (slot.slotId !== null) {
      const base = baselineById.get(slot.slotId)
      if (base && slot.label.trim() !== base.label.trim()) {
        changes.push(`Rename slot “${base.label}” to “${slot.label.trim()}” on save.`)
      } else if (base && !slot.issuedInvitation && slot.instrumentId !== base.instrumentId) {
        changes.push(`Update empty slot “${slot.label.trim() || base.label}” instrument on save.`)
      }
    }
  }

  return changes
}

export function isLineupDirty(slots, baseline) {
  if (slots.length !== baseline.length) return true
  return slots.some((slot, index) => {
    const base = baseline[index]
    return (
      slot.slotId !== base.slotId ||
      slot.templateSlotId !== base.templateSlotId ||
      slot.instrumentId !== base.instrumentId ||
      slot.label.trim() !== base.label.trim() ||
      slot.userId !== base.userId
    )
  })
}

export function validateLineupSlots(slots, instruments, members) {
  const validInstrumentIds = new Set((instruments ?? []).map((item) => item.instrumentId))
  const memberMap = new Map((members ?? []).map((member) => [member.userId, member]))
  const seenUsers = new Set()
  const slotErrors = {}
  let firstInvalid = null

  const lineupError = slots.length < 1
    ? 'Keep at least 1 instrument slot.'
    : slots.length > MAX_LINEUP_SLOTS
      ? `Use at most ${MAX_LINEUP_SLOTS} instrument slots.`
      : null

  for (const slot of slots) {
    const errors = {}
    const instrumentId = Number(slot.instrumentId)
    const validInstrument = Boolean(slot.instrumentId) && Number.isSafeInteger(instrumentId) && instrumentId > 0 && validInstrumentIds.has(instrumentId)
    if (!validInstrument) {
      errors.instrument = 'Select an instrument.'
    }
    const labelError = validateSlotLabel(slot.label.trim())
    if (labelError) {
      errors.label = labelError
    }
    if (slot.userId) {
      const userId = Number(slot.userId)
      const member = Number.isSafeInteger(userId) && userId > 0 ? memberMap.get(userId) : null
      if (!member) {
        errors.user = 'Select an active band member.'
      } else if (seenUsers.has(userId)) {
        errors.user = 'A musician can occupy only one slot.'
      } else if (!isRetainedAssignment(slot) && validInstrument && !(member.instrumentIds ?? []).includes(instrumentId)) {
        errors.user = 'This musician is not eligible for the selected instrument.'
      }
      if (Number.isSafeInteger(userId) && userId > 0) seenUsers.add(userId)
    }

    if (Object.keys(errors).length > 0) {
      slotErrors[slot.key] = errors
      if (!firstInvalid) {
        firstInvalid = {
          key: slot.key,
          part: errors.instrument ? 'instrument' : errors.label ? 'label' : 'user',
        }
      }
    }
  }

  return { lineupError, slotErrors, firstInvalid }
}

export function normalizeLineupSlots(slots) {
  return slots.map((slot) => ({
    ...(slot.slotId !== null && slot.slotId !== undefined ? { slotId: slot.slotId } : { clientKey: slot.clientKey }),
    templateSlotId: slot.templateSlotId ?? null,
    instrumentId: Number(slot.instrumentId),
    label: slot.label.trim(),
    userId: slot.userId ? Number(slot.userId) : null,
  }))
}

export function mapSlotValidationDetails(details, slots) {
  let lineupError = null
  const slotErrors = {}
  const unmappedMessages = []
  let firstInvalid = null

  for (const detail of details) {
    if (!detail?.field || !detail?.message) continue
    if (detail.field === 'slots') {
      lineupError = lineupError ? `${lineupError} ${detail.message}` : detail.message
      continue
    }
    const match = /^slots\.(\d+)\.(instrumentId|label|userId)$/.exec(detail.field)
    if (match) {
      const slot = slots[Number(match[1])]
      if (slot) {
        const part = match[2] === 'instrumentId' ? 'instrument' : match[2] === 'userId' ? 'user' : 'label'
        slotErrors[slot.key] = { ...(slotErrors[slot.key] ?? {}), [part]: detail.message }
        if (!firstInvalid) firstInvalid = { key: slot.key, part }
        continue
      }
    }
    if (detail.field.startsWith('slots.')) {
      unmappedMessages.push(detail.message)
    }
  }

  return { lineupError, slotErrors, unmappedMessages, firstInvalid }
}

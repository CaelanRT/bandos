import { composeValidators, maxLength, required } from '../../utils/validation.js'
import { sortMembers } from '../bands/api.js'

export const MAX_LINEUP_SLOTS = 50

const validateSlotLabel = composeValidators(required('Enter a slot label.'), maxLength(50))

export function createTemplateLineupSlots(instrumentation) {
  return [...(instrumentation ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((slot) => {
      const clientKey = crypto.randomUUID()
      return {
        key: clientKey,
        slotId: null,
        clientKey,
        templateSlotId: slot.slotId,
        instrumentId: String(slot.instrumentId),
        label: slot.label,
        labelEdited: true,
        userId: '',
      }
    })
}

export function createEmptyLineupSlot() {
  const clientKey = crypto.randomUUID()
  return {
    key: clientKey,
    slotId: null,
    clientKey,
    templateSlotId: null,
    instrumentId: '',
    label: '',
    labelEdited: false,
    userId: '',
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

export function isLineupDirty(slots, baseline) {
  if (slots.length !== baseline.length) return true
  return slots.some((slot, index) => {
    const base = baseline[index]
    return (
      slot.slotId !== base.slotId ||
      slot.templateSlotId !== base.templateSlotId ||
      slot.instrumentId !== base.instrumentId ||
      slot.label !== base.label ||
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
      } else if (validInstrument && !(member.instrumentIds ?? []).includes(instrumentId)) {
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

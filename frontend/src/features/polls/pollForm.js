import { isLaterSameDay, isRealDate, isSupportedTimezone, isTime, resolveLocalDateTime } from '../events/schedule.js'
import { createUuid } from '../../utils/uuid.js'

export const MAX_POLL_OPTIONS = 30

export const pollFieldNames = ['name', 'location', 'timezone', 'description']

export const emptyPollValues = {
  name: '',
  location: '',
  timezone: '',
  description: '',
}

export function normalizePollValues(values) {
  return {
    name: values.name.trim(),
    location: values.location.trim(),
    timezone: values.timezone.trim(),
    description: values.description.trim() || null,
  }
}

export function pollValues(poll) {
  return Object.fromEntries(pollFieldNames.map((field) => [field, poll[field] ?? '']))
}

export function changedPollValues(values, originalValues) {
  const current = normalizePollValues(values)
  const original = normalizePollValues(originalValues)
  return Object.fromEntries(
    pollFieldNames
      .filter((field) => current[field] !== original[field])
      .map((field) => [field, current[field]]),
  )
}

export function validatePollValues(values) {
  const body = normalizePollValues(values)
  const errors = {}
  if (!body.name) errors.name = 'Enter a poll name.'
  else if (body.name.length > 100) errors.name = 'Use 100 characters or fewer.'
  if (!body.location) errors.location = 'Enter a location.'
  else if (body.location.length > 255) errors.location = 'Use 255 characters or fewer.'
  if (!body.timezone) errors.timezone = 'Choose a timezone.'
  else if (body.timezone.length > 255 || !isSupportedTimezone(body.timezone)) errors.timezone = 'Choose a supported timezone.'
  if (body.description !== null && body.description.length > 2000) errors.description = 'Use 2,000 characters or fewer.'
  return errors
}

export function createEmptyPollOption() {
  const clientKey = createUuid()
  return {
    key: clientKey,
    optionId: null,
    clientKey,
    revision: null,
    date: '',
    startTime: '',
    endTime: '',
    originalDate: null,
    originalStartTime: null,
    originalEndTime: null,
    originalStartsAt: null,
    originalEndsAt: null,
  }
}

export function createPollOptions(pollOptions) {
  return (pollOptions ?? []).map((option) => ({
    key: `option-${option.optionId}`,
    optionId: option.optionId,
    clientKey: null,
    revision: option.revision,
    date: option.date,
    startTime: option.startTime,
    endTime: option.endTime,
    originalDate: option.date,
    originalStartTime: option.startTime,
    originalEndTime: option.endTime,
    originalStartsAt: option.startsAt,
    originalEndsAt: option.endsAt,
  }))
}

export function isPollOptionsDirty(options, baseline) {
  if (options.length !== baseline.length) return true
  return options.some((option, index) => {
    const base = baseline[index]
    return (
      option.optionId !== base.optionId ||
      option.date !== base.date ||
      option.startTime !== base.startTime ||
      option.endTime !== base.endTime
    )
  })
}

export function evaluatePollOption(option, timezone) {
  const tz = typeof timezone === 'string' ? timezone.trim() : ''
  const validTz = Boolean(tz) && tz.length <= 255 && isSupportedTimezone(tz)
  const validShape = isRealDate(option.date) && isTime(option.startTime) && isTime(option.endTime) && isLaterSameDay(option.startTime, option.endTime)
  const startInstant = validTz && isRealDate(option.date) && isTime(option.startTime)
    ? resolveLocalDateTime(option.date, option.startTime, tz)
    : null
  const endInstant = validTz && isRealDate(option.date) && isTime(option.endTime)
    ? resolveLocalDateTime(option.date, option.endTime, tz)
    : null

  if (option.optionId === null || option.optionId === undefined) {
    return { changed: true, startInstant, endInstant, validShape, validTz }
  }

  const localChanged = (
    option.date !== option.originalDate ||
    option.startTime !== option.originalStartTime ||
    option.endTime !== option.originalEndTime
  )
  const originalStartMs = Date.parse(option.originalStartsAt)
  const originalEndMs = Date.parse(option.originalEndsAt)
  const instantChanged = (
    startInstant !== null &&
    endInstant !== null &&
    (startInstant.getTime() !== originalStartMs || endInstant.getTime() !== originalEndMs)
  )
  return {
    changed: localChanged || instantChanged,
    startInstant,
    endInstant,
    validShape,
    validTz,
  }
}

export function isPollOptionElapsed(option, now = new Date()) {
  if (option.optionId === null || option.optionId === undefined || !option.originalStartsAt) return false
  const startMs = Date.parse(option.originalStartsAt)
  return Number.isFinite(startMs) && startMs <= now.getTime()
}

export function validatePollOptions(options, timezone, now = new Date()) {
  const tz = typeof timezone === 'string' ? timezone.trim() : ''
  const validTz = Boolean(tz) && tz.length <= 255 && isSupportedTimezone(tz)
  const optionErrors = {}
  const seenRanges = new Map()
  let firstInvalid = null

  let optionsError = options.length < 1
    ? 'Add at least 1 proposed option.'
    : options.length > MAX_POLL_OPTIONS
      ? `Use at most ${MAX_POLL_OPTIONS} proposed options.`
      : null

  for (const option of options) {
    const errors = {}
    if (!option.date) errors.date = 'Choose a date.'
    else if (!isRealDate(option.date)) errors.date = 'Enter a real date.'
    if (!option.startTime) errors.startTime = 'Choose a start time.'
    else if (!isTime(option.startTime)) errors.startTime = 'Enter a valid start time.'
    if (!option.endTime) errors.endTime = 'Choose an end time.'
    else if (!isTime(option.endTime)) errors.endTime = 'Enter a valid end time.'
    if (isTime(option.startTime) && isTime(option.endTime) && !isLaterSameDay(option.startTime, option.endTime)) {
      errors.endTime = 'End time must be later than start time.'
    }

    if (validTz && !errors.date && !errors.startTime) {
      const evaluated = evaluatePollOption(option, tz)
      if (evaluated.startInstant === null) {
        errors.startTime = 'That local start time does not exist in the selected timezone.'
      } else if (evaluated.changed && evaluated.startInstant <= now) {
        errors.startTime = 'Choose a start time in the future.'
      }
      if (!errors.endTime) {
        if (evaluated.endInstant === null) {
          errors.endTime = 'That local end time does not exist in the selected timezone.'
        } else if (evaluated.startInstant !== null && evaluated.endInstant <= evaluated.startInstant) {
          errors.endTime = 'End time must be later than start time.'
        }
      }
      if (!errors.startTime && !errors.endTime && evaluated.startInstant !== null && evaluated.endInstant !== null) {
        const rangeKey = `${evaluated.startInstant.getTime()}/${evaluated.endInstant.getTime()}`
        if (seenRanges.has(rangeKey)) {
          errors.startTime = 'This option duplicates another option’s resolved date and time range.'
          if (!optionsError) optionsError = 'Remove or change duplicate date and time options.'
        } else {
          seenRanges.set(rangeKey, option.key)
        }
      }
    }

    if (Object.keys(errors).length > 0) {
      optionErrors[option.key] = errors
      if (!firstInvalid) {
        firstInvalid = {
          key: option.key,
          part: errors.date ? 'date' : errors.startTime ? 'startTime' : 'endTime',
        }
      }
    }
  }

  return { optionsError, optionErrors, firstInvalid }
}

export function normalizePollOptions(options) {
  return options.map((option) => ({
    ...(option.optionId !== null && option.optionId !== undefined
      ? { optionId: option.optionId }
      : { clientKey: option.clientKey }),
    date: option.date,
    startTime: option.startTime,
    endTime: option.endTime,
  }))
}

export function mapOptionValidationDetails(details, options) {
  let optionsError = null
  const optionErrors = {}
  const unmappedMessages = []
  let firstInvalid = null

  for (const detail of details) {
    if (!detail?.field || !detail?.message) continue
    if (detail.field === 'options') {
      optionsError = optionsError ? `${optionsError} ${detail.message}` : detail.message
      continue
    }
    const match = /^options\.(\d+)\.(date|startTime|endTime)$/.exec(detail.field)
    if (match) {
      const option = options[Number(match[1])]
      if (option) {
        const part = match[2]
        optionErrors[option.key] = { ...(optionErrors[option.key] ?? {}), [part]: detail.message }
        if (!firstInvalid) firstInvalid = { key: option.key, part }
        continue
      }
    }
    if (detail.field.startsWith('options.')) {
      unmappedMessages.push(detail.message)
    }
  }

  return { optionsError, optionErrors, unmappedMessages, firstInvalid }
}

export function classifyPollOptionsImpact(options, baselineOptions, timezone, originalTimezone) {
  const currentIds = new Set(options.filter((option) => option.optionId !== null).map((option) => option.optionId))
  const removedCount = (baselineOptions ?? []).filter((option) => option.optionId !== null && !currentIds.has(option.optionId)).length
  let addedCount = 0
  let changedCount = 0
  let unchangedCount = 0
  let timezoneShiftedCount = 0
  let invalidTimezone = false

  const tz = typeof timezone === 'string' ? timezone.trim() : ''
  const origTz = typeof originalTimezone === 'string' ? originalTimezone.trim() : ''
  const timezoneChanged = tz !== origTz

  for (const option of options) {
    if (option.optionId === null) {
      addedCount += 1
      continue
    }
    const evaluated = evaluatePollOption(option, tz)
    if (!evaluated.validTz || evaluated.startInstant === null || evaluated.endInstant === null) {
      if (timezoneChanged) invalidTimezone = true
      if (option.date !== option.originalDate || option.startTime !== option.originalStartTime || option.endTime !== option.originalEndTime) {
        changedCount += 1
      } else {
        unchangedCount += 1
      }
      continue
    }
    if (evaluated.changed) {
      changedCount += 1
      const localUnchanged = (
        option.date === option.originalDate &&
        option.startTime === option.originalStartTime &&
        option.endTime === option.originalEndTime
      )
      if (timezoneChanged && localUnchanged) timezoneShiftedCount += 1
    } else {
      unchangedCount += 1
    }
  }

  const timezoneImpact = !timezoneChanged
    ? 'none'
    : invalidTimezone
      ? 'invalid'
      : timezoneShiftedCount > 0
        ? 'meaningful'
        : 'alias'

  const triggersUpdateEmails = addedCount > 0 || changedCount > 0 || removedCount > 0

  return {
    addedCount,
    changedCount,
    unchangedCount,
    removedCount,
    timezoneImpact,
    triggersUpdateEmails,
  }
}

export function createPollLineupSlots(pollSlots, responses = [], totalOptions = 0) {
  const responseByUser = new Map((responses ?? []).map((row) => [row.userId, row]))
  return [...(pollSlots ?? [])]
    .sort((a, b) => a.position - b.position)
    .map((slot) => {
      const response = slot.musician ? responseByUser.get(slot.musician.userId) ?? null : null
      return {
        key: `slot-${slot.slotId}`,
        slotId: slot.slotId,
        clientKey: null,
        templateSlotId: slot.templateSlotId ?? null,
        instrumentId: String(slot.instrumentId),
        originalInstrumentId: String(slot.instrumentId),
        instrumentName: slot.instrumentName,
        label: slot.label,
        labelEdited: true,
        userId: slot.musician ? String(slot.musician.userId) : '',
        issuedInvitation: slot.musician
          ? {
            ...slot.musician,
            savedAnswersCount: response ? response.answers.length : 0,
            totalOptions,
            needsResponse: response ? response.needsResponse : true,
          }
          : null,
      }
    })
}

function personLabel(person) {
  return `${person.firstName} ${person.lastName} (@${person.username})`
}

export function formatPollIssuedSlot(issued) {
  const name = personLabel(issued)
  if (!issued.totalOptions || issued.savedAnswersCount === 0) {
    return `Currently invited: ${name} — Unanswered`
  }
  if (issued.needsResponse) {
    return `Currently invited: ${name} — Saved ${issued.savedAnswersCount} of ${issued.totalOptions} answers`
  }
  return `Currently invited: ${name} — Answered all ${issued.totalOptions} options`
}

export function describePollSlotPendingChange(slot, members, instruments) {
  const memberMap = new Map((members ?? []).map((member) => [member.userId, member]))
  const instrumentMap = new Map((instruments ?? []).map((instrument) => [instrument.instrumentId, instrument]))
  const issued = slot.issuedInvitation

  if (issued) {
    const issuedName = personLabel(issued)
    if (!slot.userId) {
      return `Pending removal: will remove ${issuedName} from this poll (excluding their votes and queuing a preference-controlled removal email on save). They remain in the band.`
    }
    if (slot.userId !== String(issued.userId)) {
      const selected = memberMap.get(Number(slot.userId))
      const selectedName = selected ? personLabel(selected) : 'the selected musician'
      return `Pending replacement: will remove ${issuedName} from this poll (excluding their votes; they remain in the band) and invite ${selectedName} as unanswered on save. Replacements never inherit previous answers.`
    }
    if (slot.instrumentId !== slot.originalInstrumentId) {
      const instrument = instrumentMap.get(Number(slot.instrumentId))
      return `Pending instrument change: will retire ${issuedName}’s current poll assignment (without inheriting old votes) and invite them for ${instrument?.name ?? 'the selected instrument'} as unanswered on save.`
    }
    return null
  }

  if (slot.userId) {
    const selected = memberMap.get(Number(slot.userId))
    const selectedName = selected ? personLabel(selected) : 'the selected musician'
    return `Pending invitation: will invite ${selectedName} as unanswered for every current option on save (preference-controlled email).`
  }
  if (slot.slotId === null) {
    return 'New empty slot: will be added on save.'
  }
  return null
}

export function summarizePollLineupChanges(slots, baselineSlots, members, instruments) {
  const currentIds = new Set(slots.filter((slot) => slot.slotId !== null).map((slot) => slot.slotId))
  const baselineById = new Map((baselineSlots ?? []).filter((slot) => slot.slotId !== null).map((slot) => [slot.slotId, slot]))
  const changes = []

  for (const base of baselineSlots ?? []) {
    if (base.slotId === null || currentIds.has(base.slotId)) continue
    if (base.issuedInvitation) {
      changes.push(`Remove slot “${base.label}”: removes ${personLabel(base.issuedInvitation)} from this poll (excluding their votes and queuing a preference-controlled removal email on save; they remain in the band).`)
    } else {
      changes.push(`Remove empty slot “${base.label}” on save.`)
    }
  }

  for (const slot of slots) {
    const slotChange = describePollSlotPendingChange(slot, members, instruments)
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

import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { composeValidators, maxLength, required } from '../../utils/validation.js'
import { AddCustomInstrument } from './AddCustomInstrument.jsx'
import { updateInstrumentation } from './api.js'
import { cacheSavedBand, checkBand, removeBandAccess } from './queries.js'

const MAX_SLOTS = 50
const validateSlotLabel = composeValidators(required('Enter a slot label.'), maxLength(50))

function createSlotRows(instrumentation) {
  return [...instrumentation]
    .sort((a, b) => a.position - b.position)
    .map((slot) => ({
      key: `slot-${slot.slotId}`,
      slotId: slot.slotId,
      instrumentId: String(slot.instrumentId),
      label: slot.label,
      labelEdited: true,
    }))
}

function createEmptyRow(key) {
  return { key: `new-${key}`, slotId: null, instrumentId: '', label: '', labelEdited: false }
}

function isSlotsDirty(slots, baseline) {
  if (slots.length !== baseline.length) return true
  return slots.some((slot, index) => {
    const base = baseline[index]
    return slot.slotId !== base.slotId ||
      slot.instrumentId !== base.instrumentId ||
      slot.label !== base.label
  })
}

function validateSlot(slot, validInstrumentIds) {
  const errors = {}
  const id = Number(slot.instrumentId)
  if (!slot.instrumentId || !Number.isSafeInteger(id) || id <= 0 || !validInstrumentIds.has(id)) {
    errors.instrument = 'Select an instrument.'
  }
  const labelError = validateSlotLabel(slot.label.trim())
  if (labelError) errors.label = labelError
  return errors
}

function suggestLabelForInstrument(slots, targetKey, instrumentId, instrumentName) {
  const others = slots.filter((slot) => slot.key !== targetKey)
  const hasSameInstrument = others.some((slot) => slot.instrumentId === instrumentId)
  if (!hasSameInstrument) return instrumentName
  const usedLabels = new Set(others.map((slot) => slot.label.trim().toLowerCase()))
  let number = 2
  while (usedLabels.has(`${instrumentName} ${number}`.toLowerCase())) number += 1
  const suggested = `${instrumentName} ${number}`
  return suggested.length <= 50 ? suggested : instrumentName.slice(0, 50)
}

function slotAffectsDefault(defaultLineup, slotId) {
  if (!defaultLineup || slotId === null) return false
  return defaultLineup.assignments.some((assignment) => assignment.slotId === slotId) ||
    defaultLineup.invalidReasons.some((reason) => reason.slotId === slotId)
}

function isRetryBlocked(retryAt) {
  return Boolean(retryAt && Date.now() < retryAt)
}

export function BandInstrumentation({ band, disabled = false, onDenied, onStateChange }) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const nextSlotKey = useRef(1)
  const [baseline, setBaseline] = useState(() => createSlotRows(band.instrumentation))
  const [slots, setSlots] = useState(() => baseline.map((slot) => ({ ...slot })))
  const [version, setVersion] = useState(band.version)
  const [slotTouched, setSlotTouched] = useState({})
  const [slotErrors, setSlotErrors] = useState({})
  const [instrumentationError, setInstrumentationError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [message, setMessage] = useState(null)
  const [pending, setPending] = useState(false)
  const [customUnresolvedKeys, setCustomUnresolvedKeys] = useState([])
  const [retryAt, setRetryAt] = useState(null)
  const [pendingRemoval, setPendingRemoval] = useState(null)
  const [focusRequest, setFocusRequest] = useState(0)

  const notice = useRef(null)
  const removeDialog = useRef(null)
  const removeCancel = useRef(null)
  const removeReturnFocus = useRef(null)
  const slotRefs = useRef(new Map())
  const focusTargetRef = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const dirty = isSlotsDirty(slots, baseline)
  const catalog = band.instruments ?? []
  const validInstrumentIds = new Set(catalog.map((item) => item.instrumentId))
  const unresolved = mutation.unresolved || customUnresolvedKeys.length > 0

  // Sync untouched instrumentation form with fresh server band state.
  const baselineMatchesServer = !isSlotsDirty(
    baseline,
    [...band.instrumentation]
      .sort((a, b) => a.position - b.position)
      .map((slot) => ({ slotId: slot.slotId, instrumentId: String(slot.instrumentId), label: slot.label })),
  )
  if (!dirty && !mutation.locked && (version !== band.version || !baselineMatchesServer)) {
    const nextRows = createSlotRows(band.instrumentation)
    setBaseline(nextRows)
    setSlots(nextRows.map((slot) => ({ ...slot })))
    setVersion(band.version)
  }

  function requestFocus(target) {
    focusTargetRef.current = target
    setFocusRequest((value) => value + 1)
  }

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    onStateChange?.({ dirty, pending, unresolved })
  }, [dirty, pending, unresolved, onStateChange])

  useEffect(() => {
    if (formError && !focusTargetRef.current) notice.current?.focus()
  }, [formError])

  useEffect(() => {
    if (!focusRequest || pending) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (!target) return
    if (target.type === 'slot') slotRefs.current.get(`${target.key}:${target.part}`)?.focus()
    else if (target.type === 'notice') notice.current?.focus()
  }, [focusRequest, pending])

  useEffect(() => {
    if (!pendingRemoval) return
    const element = removeDialog.current
    const previous = removeReturnFocus.current
    element.showModal()
    removeCancel.current?.focus()
    return () => {
      element.close()
      if (removeReturnFocus.current === previous && previous?.isConnected) previous.focus()
    }
  }, [pendingRemoval])

  function setSlotRef(key, part) {
    const id = `${key}:${part}`
    return (node) => {
      if (node) slotRefs.current.set(id, node)
      else slotRefs.current.delete(id)
    }
  }

  function updateSlotError(slot, part) {
    const errors = validateSlot(slot, validInstrumentIds)
    setSlotErrors((current) => {
      const existing = { ...(current[slot.key] ?? {}) }
      if (errors[part]) existing[part] = errors[part]
      else delete existing[part]
      if (Object.keys(existing).length === 0) {
        const { [slot.key]: _removed, ...rest } = current
        return rest
      }
      return { ...current, [slot.key]: existing }
    })
  }

  function markSlotTouched(slot, part) {
    setSlotTouched((current) => ({ ...current, [`${slot.key}:${part}`]: true }))
    updateSlotError(slot, part)
  }

  function handleInstrumentChange(slotKey, rawValue) {
    const selected = catalog.find((item) => String(item.instrumentId) === rawValue)
    const updatedSlots = slots.map((slot) => {
      if (slot.key !== slotKey) return slot
      const nextLabel = slot.labelEdited
        ? slot.label
        : selected
          ? suggestLabelForInstrument(slots, slotKey, rawValue, selected.name)
          : ''
      return { ...slot, instrumentId: rawValue, label: nextLabel }
    })
    setSlots(updatedSlots)
    setInstrumentationError(null)
    setMessage(null)
    const updated = updatedSlots.find((slot) => slot.key === slotKey)
    if (updated) {
      if (slotTouched[`${slotKey}:instrument`]) updateSlotError(updated, 'instrument')
      if (slotTouched[`${slotKey}:label`]) updateSlotError(updated, 'label')
    }
  }

  function handleLabelChange(slotKey, value) {
    const updatedSlots = slots.map((slot) => slot.key !== slotKey ? slot : {
      ...slot, label: value, labelEdited: true,
    })
    setSlots(updatedSlots)
    setMessage(null)
    const updated = updatedSlots.find((slot) => slot.key === slotKey)
    if (updated && slotTouched[`${slotKey}:label`]) updateSlotError(updated, 'label')
  }

  function addSlot() {
    if (controlsDisabled || slots.length >= MAX_SLOTS) return
    const row = createEmptyRow(nextSlotKey.current++)
    setSlots((current) => [...current, row])
    setInstrumentationError(null)
    setMessage(null)
    requestFocus({ type: 'slot', key: row.key, part: 'instrument' })
  }

  function moveSlot(index, direction) {
    if (controlsDisabled) return
    const targetIndex = index + direction
    if (targetIndex < 0 || targetIndex >= slots.length) return
    const moved = slots[index]
    const nextSlots = [...slots]
    nextSlots.splice(index, 1)
    nextSlots.splice(targetIndex, 0, moved)
    setSlots(nextSlots)
    setMessage(null)
  }

  function performRemoveSlot(index) {
    const removed = slots[index]
    if (!removed || slots.length <= 1) return
    const nextSlots = slots.filter((_, currentIndex) => currentIndex !== index)
    setSlots(nextSlots)
    setInstrumentationError(null)
    setMessage(null)
    setSlotErrors((current) => {
      const { [removed.key]: _deleted, ...rest } = current
      return rest
    })
    setCustomUnresolvedKeys((current) => current.filter((key) => key !== removed.key))
    const targetSlot = nextSlots[Math.min(index, nextSlots.length - 1)]
    if (targetSlot) requestFocus({ type: 'slot', key: targetSlot.key, part: 'instrument' })
  }

  function handleRemoveClick(index) {
    if (controlsDisabled || slots.length <= 1) return
    const slot = slots[index]
    if (slotAffectsDefault(band.defaultLineup, slot.slotId)) {
      removeReturnFocus.current = slotRefs.current.get(`${slot.key}:remove`) ?? null
      setPendingRemoval({
        key: slot.key,
        index,
        label: slot.label.trim() || `Slot ${index + 1}`,
      })
      return
    }
    performRemoveSlot(index)
  }

  function confirmRemoveSlot() {
    if (!pendingRemoval) return
    const index = slots.findIndex((slot) => slot.key === pendingRemoval.key)
    removeReturnFocus.current = null
    setPendingRemoval(null)
    if (index !== -1) performRemoveSlot(index)
  }

  function handleCustomInstrumentSaved(slotKey, { instrument, band: savedBand, reused }) {
    const selectedId = String(instrument.instrumentId)
    setVersion(savedBand.version)
    setSlots((current) => current.map((slot) => {
      if (slot.key !== slotKey) return slot
      const nextLabel = slot.labelEdited
        ? slot.label
        : suggestLabelForInstrument(current, slotKey, selectedId, instrument.name)
      return { ...slot, instrumentId: selectedId, label: nextLabel }
    }))
    setSlotErrors((current) => {
      const existing = current[slotKey]
      if (!existing) return current
      const { instrument: _cleared, ...restSlot } = existing
      if (Object.keys(restSlot).length === 0) {
        const { [slotKey]: _removed, ...rest } = current
        return rest
      }
      return { ...current, [slotKey]: restSlot }
    })
    setInstrumentationError(null)
    setFormError(null)
    setMessage(reused
      ? `“${instrument.name}” is already in the band catalog and has been selected.`
      : `Added “${instrument.name}” to the band catalog and selected it. This instrument is already saved and will remain available even if you cancel instrumentation changes.`)
  }

  function resetToBand(targetBand, statusText = null) {
    const nextRows = createSlotRows(targetBand.instrumentation)
    setBaseline(nextRows)
    setSlots(nextRows.map((slot) => ({ ...slot })))
    setVersion(targetBand.version)
    setSlotTouched({})
    setSlotErrors({})
    setInstrumentationError(null)
    setFormError(null)
    setRetryAt(null)
    setMessage(statusText)
  }

  async function reloadLatest() {
    const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (latest) resetToBand(latest, 'Latest instrumentation loaded.')
  }

  function cancelChanges() {
    if (pending || unresolved) return
    if (mutation.locked) mutation.complete()
    resetToBand(band, null)
  }

  async function submit(event) {
    event.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (disabled || submitting.current || (!dirty && !mutation.isRetry())) return
    if (isRetryBlocked(retryAt)) {
      notice.current?.focus()
      return
    }

    if (!mutation.isRetry()) {
      const nextSlotErrors = {}
      const nextSlotTouched = {}
      let firstInvalid = null
      const nextInstrumentationError = slots.length < 1
        ? 'Add at least 1 instrument slot.'
        : slots.length > MAX_SLOTS
          ? `Use at most ${MAX_SLOTS} instrument slots.`
          : null

      for (const slot of slots) {
        nextSlotTouched[`${slot.key}:instrument`] = true
        nextSlotTouched[`${slot.key}:label`] = true
        const errors = validateSlot(slot, validInstrumentIds)
        if (Object.keys(errors).length > 0) {
          nextSlotErrors[slot.key] = errors
          if (!firstInvalid) {
            firstInvalid = { type: 'slot', key: slot.key, part: errors.instrument ? 'instrument' : 'label' }
          }
        }
      }

      setSlotTouched((current) => ({ ...current, ...nextSlotTouched }))
      setSlotErrors(nextSlotErrors)
      setInstrumentationError(nextInstrumentationError)
      setFormError(null)
      setMessage(null)

      if (firstInvalid || nextInstrumentationError) {
        requestFocus(firstInvalid ?? { type: 'notice' })
        return
      }
    }

    submitting.current = true
    setPending(true)
    const signal = lifetime.current.signal
    const payload = {
      expectedVersion: version,
      slots: slots.map((slot) => ({
        ...(slot.slotId === null ? {} : { slotId: slot.slotId }),
        instrumentId: Number(slot.instrumentId),
        label: slot.label.trim(),
      })),
    }

    try {
      const saved = await updateInstrumentation(mutation.request, band.bandId, payload, signal)
      if (signal.aborted) return
      mutation.complete()
      if (await cacheSavedBand(client, saved, signal)) {
        resetToBand(saved, 'Instrumentation saved.')
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        await onDenied?.(signal)
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const nextSlotErrors = {}
        const remaining = []
        let nextInstrumentationError = null
        let firstTarget = null

        for (const detail of details) {
          if (detail.field === 'slots') {
            nextInstrumentationError = detail.message
          } else {
            const match = /^slots\.(\d+)\.(instrumentId|label|slotId)$/.exec(detail.field)
            const targetSlot = match ? slots[Number(match[1])] : null
            if (targetSlot) {
              const part = match[2] === 'label' ? 'label' : 'instrument'
              nextSlotErrors[targetSlot.key] = { ...(nextSlotErrors[targetSlot.key] ?? {}), [part]: detail.message }
              firstTarget ??= { type: 'slot', key: targetSlot.key, part }
            } else if (detail.message) {
              remaining.push(detail.message)
            }
          }
        }

        setSlotErrors(nextSlotErrors)
        setInstrumentationError(nextInstrumentationError)
        setFormError(remaining.join(' ') || (details.length ? null : 'Check the instrumentation slots and try again.'))
        if (firstTarget) requestFocus(firstTarget)
        else if (remaining.length || !details.length) requestFocus({ type: 'notice' })
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        setFormError('The request was rejected. Review your instrumentation and try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  const controlsDisabled = disabled || pending || mutation.locked
  const atSlotLimit = slots.length >= MAX_SLOTS

  return (
    <section className="band-instrumentation-section" aria-labelledby="instrumentation-heading">
      <h3 id="instrumentation-heading">Instrumentation</h3>
      <p className="field-hint">
        Edit 1–{MAX_SLOTS} ordered template slots ({slots.length} of {MAX_SLOTS}). Changes update the starting template for future events and rehearsal polls and may affect whether a saved default lineup applies. Existing event and poll snapshots stay unchanged.
      </p>
      <form className="band-form" aria-label="Band instrumentation" onSubmit={submit} noValidate>
        {message && <p role="status">{message}</p>}
        {formError && <p ref={notice} role="alert" tabIndex="-1">{formError}</p>}
        <MutationRecovery
          mutation={mutation}
          pending={pending}
          onRetry={() => submit({ preventDefault() {} })}
          onReload={reloadLatest}
        />
        {instrumentationError && <p className="field-error" role="alert">{instrumentationError}</p>}
        <ol className="instrumentation-list">
          {slots.map((slot, index) => {
            const errors = slotErrors[slot.key] ?? {}
            const rowNumber = index + 1
            const selectId = `settings-slot-instrument-${slot.key}`
            const labelId = `settings-slot-label-${slot.key}`
            return (
              <li key={slot.key} className="instrumentation-row">
                <div className="instrumentation-field">
                  <label htmlFor={selectId}>Slot {rowNumber} instrument</label>
                  <select
                    ref={setSlotRef(slot.key, 'instrument')}
                    id={selectId}
                    value={slot.instrumentId}
                    disabled={controlsDisabled}
                    aria-invalid={Boolean(errors.instrument)}
                    aria-describedby={errors.instrument ? `${selectId}-error` : undefined}
                    onBlur={() => markSlotTouched(slot, 'instrument')}
                    onChange={(event) => handleInstrumentChange(slot.key, event.target.value)}
                  >
                    <option value="">Select an instrument</option>
                    {catalog.map((instrument) => (
                      <option key={instrument.instrumentId} value={String(instrument.instrumentId)}>
                        {instrument.name}
                      </option>
                    ))}
                  </select>
                  <div className="instrumentation-custom-action">
                    <AddCustomInstrument
                      bandId={band.bandId}
                      expectedVersion={version}
                      existingInstruments={catalog}
                      disabled={controlsDisabled}
                      ariaLabel={`Add custom instrument for slot ${rowNumber}`}
                      onSaved={(result) => handleCustomInstrumentSaved(slot.key, result)}
                      onDenied={onDenied}
                      onReloadLatest={reloadLatest}
                      onUnresolvedChange={(isUnresolved) => {
                        setCustomUnresolvedKeys((current) => isUnresolved
                          ? (current.includes(slot.key) ? current : [...current, slot.key])
                          : current.filter((key) => key !== slot.key))
                      }}
                    />
                  </div>
                  {errors.instrument && <p id={`${selectId}-error`} className="field-error">{errors.instrument}</p>}
                </div>

                <div className="instrumentation-field">
                  <label htmlFor={labelId}>Slot {rowNumber} label</label>
                  <input
                    ref={setSlotRef(slot.key, 'label')}
                    id={labelId}
                    value={slot.label}
                    disabled={controlsDisabled}
                    aria-invalid={Boolean(errors.label)}
                    aria-describedby={errors.label ? `${labelId}-error` : undefined}
                    onBlur={() => markSlotTouched(slot, 'label')}
                    onChange={(event) => handleLabelChange(slot.key, event.target.value)}
                  />
                  {errors.label && <p id={`${labelId}-error`} className="field-error">{errors.label}</p>}
                </div>

                <div className="instrumentation-row-actions">
                  <button
                    type="button"
                    disabled={controlsDisabled || index === 0}
                    aria-label={`Move slot ${rowNumber} up`}
                    onClick={() => moveSlot(index, -1)}
                  >
                    Up
                  </button>
                  <button
                    type="button"
                    disabled={controlsDisabled || index === slots.length - 1}
                    aria-label={`Move slot ${rowNumber} down`}
                    onClick={() => moveSlot(index, 1)}
                  >
                    Down
                  </button>
                  <button
                    ref={setSlotRef(slot.key, 'remove')}
                    type="button"
                    disabled={controlsDisabled || slots.length <= 1}
                    aria-label={`Remove slot ${rowNumber}`}
                    onClick={() => handleRemoveClick(index)}
                  >
                    Remove
                  </button>
                </div>
              </li>
            )
          })}
        </ol>
        <div className="instrumentation-actions">
          <button type="button" disabled={controlsDisabled || atSlotLimit} onClick={addSlot}>
            Add slot
          </button>
          {atSlotLimit && <p className="field-hint" role="status">Maximum of {MAX_SLOTS} instrument slots reached.</p>}
        </div>
        <div className="form-actions">
          <button type="submit" disabled={controlsDisabled || !dirty}>
            {pending ? 'Saving instrumentation…' : 'Save instrumentation'}
          </button>
          <button
            type="button"
            disabled={pending || unresolved || (!dirty && !mutation.locked && !formError)}
            onClick={cancelChanges}
          >
            Cancel instrumentation
          </button>
        </div>
        {pending && <p role="status">Saving instrumentation…</p>}
      </form>

      {pendingRemoval && (
        <dialog
          ref={removeDialog}
          className="instrumentation-remove-dialog"
          aria-labelledby="remove-slot-title"
          aria-describedby="remove-slot-description"
          onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
          onCancel={(event) => {
            event.preventDefault()
            setPendingRemoval(null)
          }}
        >
          <h2 id="remove-slot-title">Remove {pendingRemoval.label}?</h2>
          <p id="remove-slot-description">
            This slot is part of the band’s saved default lineup. Removing it will invalidate the default lineup when you save instrumentation changes. Existing event and poll snapshots stay unchanged.
          </p>
          <div className="form-actions">
            <button ref={removeCancel} type="button" onClick={() => setPendingRemoval(null)}>Cancel</button>
            <button type="button" className="band-delete-confirm" onClick={confirmRemoveSlot}>Remove slot</button>
          </div>
        </dialog>
      )}
    </section>
  )
}

import { useEffect, useMemo, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { clearDefaultLineup, memberFullName, saveDefaultLineup, sortMembers } from './api.js'
import { cacheSavedBand, checkBand, removeBandAccess } from './queries.js'

function sortSlots(instrumentation) {
  return [...(instrumentation ?? [])].sort((a, b) => a.position - b.position)
}

function createAssignmentMap(slots, defaultLineup) {
  const bySlot = new Map((defaultLineup?.assignments ?? []).map((row) => [row.slotId, String(row.userId)]))
  return Object.fromEntries(slots.map((slot) => [slot.slotId, bySlot.get(slot.slotId) ?? '']))
}

function isSameAssignments(slots, left, right) {
  return slots.every((slot) => (left[slot.slotId] ?? '') === (right[slot.slotId] ?? ''))
}

function formatInvalidReason(reason, slotMap, instrumentMap, memberMap) {
  const slot = slotMap.get(reason.slotId)
  const slotLabel = slot ? slot.label : `Slot #${reason.slotId}`
  const instrumentName = slot ? (instrumentMap.get(slot.instrumentId) ?? 'this instrument') : 'this instrument'
  const member = reason.userId ? memberMap.get(reason.userId) : null
  const memberLabel = member
    ? `${memberFullName(member)} (@${member.username})`
    : reason.userId
      ? `Unavailable member (User #${reason.userId})`
      : 'Assigned musician'

  if (reason.code === 'MISSING_SLOT') {
    return `${slotLabel}: no musician assigned. Select an eligible band member.`
  }
  if (reason.code === 'MEMBER_UNAVAILABLE') {
    return `${slotLabel}: ${memberLabel} is no longer an active band member. Select another eligible member.`
  }
  return `${slotLabel}: ${memberLabel} is no longer eligible for ${instrumentName}. Select another eligible member or update eligibility in Members.`
}

function formatSlotReason(reason, instrumentName, memberMap) {
  if (reason.code === 'MISSING_SLOT') {
    return 'Missing assignment for this slot. Select an eligible band member.'
  }
  const member = reason.userId ? memberMap.get(reason.userId) : null
  if (reason.code === 'MEMBER_UNAVAILABLE') {
    const label = member ? `${memberFullName(member)} (@${member.username})` : `Unavailable member (User #${reason.userId})`
    return `${label} is no longer an active band member.`
  }
  const label = member ? `${memberFullName(member)} (@${member.username})` : `User #${reason.userId}`
  return `${label} is no longer eligible for ${instrumentName}.`
}

export function BandDefaultLineup({ band, disabled = false, onDenied, onStateChange }) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const saveMutation = useMutationIntent(authenticatedRequest)
  const clearMutation = useMutationIntent(authenticatedRequest)

  const slots = useMemo(() => sortSlots(band.instrumentation), [band.instrumentation])
  const instrumentMap = useMemo(
    () => new Map((band.instruments ?? []).map((item) => [item.instrumentId, item.name])),
    [band.instruments],
  )
  const memberMap = useMemo(
    () => new Map((band.members ?? []).map((member) => [member.userId, member])),
    [band.members],
  )
  const sortedMembers = useMemo(() => sortMembers(band.members ?? []), [band.members])
  const slotMap = useMemo(() => new Map(slots.map((slot) => [slot.slotId, slot])), [slots])
  const serverAssignments = useMemo(
    () => createAssignmentMap(slots, band.defaultLineup),
    [slots, band.defaultLineup],
  )

  const [baseline, setBaseline] = useState(() => serverAssignments)
  const [assignments, setAssignments] = useState(() => ({ ...serverAssignments }))
  const [version, setVersion] = useState(band.version)
  const [slotErrors, setSlotErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [message, setMessage] = useState(null)
  const [pendingAction, setPendingAction] = useState(null)
  const [retryAt, setRetryAt] = useState(null)
  const [focusRequest, setFocusRequest] = useState(0)

  const notice = useRef(null)
  const selectRefs = useRef(new Map())
  const focusTargetRef = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const dirty = !isSameAssignments(slots, assignments, baseline)
  const pending = pendingAction !== null
  const anyLocked = saveMutation.locked || clearMutation.locked
  const unresolved = saveMutation.unresolved || clearMutation.unresolved

  // Sync untouched default-lineup form with fresh authoritative band state.
  if (!dirty && !anyLocked && (version !== band.version || !isSameAssignments(slots, baseline, serverAssignments))) {
    setBaseline(serverAssignments)
    setAssignments({ ...serverAssignments })
    setVersion(band.version)
    if (Object.keys(slotErrors).length > 0) setSlotErrors({})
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
    if (target.type === 'slot') selectRefs.current.get(target.slotId)?.focus()
    else if (target.type === 'notice') notice.current?.focus()
  }, [focusRequest, pending])

  function setSelectRef(slotId) {
    return (node) => {
      if (node) selectRefs.current.set(slotId, node)
      else selectRefs.current.delete(slotId)
    }
  }

  function resetToBand(targetBand, statusText = null) {
    const nextSlots = sortSlots(targetBand.instrumentation)
    const nextMap = createAssignmentMap(nextSlots, targetBand.defaultLineup)
    setBaseline(nextMap)
    setAssignments({ ...nextMap })
    setVersion(targetBand.version)
    setSlotErrors({})
    setFormError(null)
    setRetryAt(null)
    setMessage(statusText)
  }

  async function reloadLatest() {
    const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (latest) resetToBand(latest, 'Latest default lineup loaded.')
  }

  function handleSelectionChange(slotId, value) {
    setAssignments((current) => ({ ...current, [slotId]: value }))
    setSlotErrors((current) => {
      if (!current[slotId]) return current
      const { [slotId]: _removed, ...rest } = current
      return rest
    })
    setFormError(null)
    setMessage(null)
  }

  function cancelChanges() {
    if (pending || unresolved) return
    if (saveMutation.locked) saveMutation.complete()
    if (clearMutation.locked) clearMutation.complete()
    resetToBand(band, null)
  }

  function validateLocalAssignments() {
    const nextErrors = {}
    const seenUsers = new Set()
    let firstInvalidSlotId = null

    for (const slot of slots) {
      const raw = assignments[slot.slotId] ?? ''
      const instrumentName = instrumentMap.get(slot.instrumentId) ?? 'this instrument'
      let error = null

      if (!raw) {
        error = 'Select an eligible musician for this slot.'
      } else {
        const userId = Number(raw)
        const member = memberMap.get(userId)
        if (!member) {
          error = 'This musician is no longer an active band member. Select another eligible member.'
        } else if (!member.instrumentIds.includes(slot.instrumentId)) {
          error = `${memberFullName(member)} is not eligible for ${instrumentName}. Select an eligible member.`
        } else if (seenUsers.has(userId)) {
          error = `${memberFullName(member)} is already assigned to another slot. Select a different member.`
        } else {
          seenUsers.add(userId)
        }
      }

      if (error) {
        nextErrors[slot.slotId] = error
        firstInvalidSlotId ??= slot.slotId
      }
    }

    return { nextErrors, firstInvalidSlotId }
  }

  async function submitSave(event) {
    event.preventDefault()
    if (saveMutation.locked && !saveMutation.isRetry()) return
    if (clearMutation.locked || disabled || submitting.current) return
    if (band.defaultLineup?.isApplicable && !dirty && !saveMutation.isRetry()) return
    if (retryAt && Date.now() < retryAt) {
      notice.current?.focus()
      return
    }

    if (!saveMutation.isRetry()) {
      const { nextErrors, firstInvalidSlotId } = validateLocalAssignments()
      setSlotErrors(nextErrors)
      setMessage(null)
      if (firstInvalidSlotId !== null) {
        setFormError('Assign a distinct eligible band member to every template slot before saving.')
        requestFocus({ type: 'slot', slotId: firstInvalidSlotId })
        return
      }
      setFormError(null)
    }

    submitting.current = true
    setPendingAction('save')
    const signal = lifetime.current.signal
    const payload = {
      expectedVersion: version,
      assignments: slots.map((slot) => ({
        slotId: slot.slotId,
        userId: Number(assignments[slot.slotId]),
      })),
    }

    try {
      const saved = await saveDefaultLineup(saveMutation.request, band.bandId, payload, signal)
      if (signal.aborted) return
      saveMutation.complete()
      if (await cacheSavedBand(client, saved, signal)) {
        resetToBand(saved, 'Default lineup saved.')
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (saveMutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        await onDenied?.(signal)
      } else if (error.code === 'DEFAULT_LINEUP_INVALID') {
        const reasons = Array.isArray(error.details) ? error.details : []
        const nextErrors = {}
        let firstSlotId = null
        for (const reason of reasons) {
          const slot = slotMap.get(reason.slotId)
          const instrumentName = slot ? (instrumentMap.get(slot.instrumentId) ?? 'this instrument') : 'this instrument'
          nextErrors[reason.slotId] = formatSlotReason(reason, instrumentName, memberMap)
          firstSlotId ??= slot ? reason.slotId : null
        }
        setSlotErrors(nextErrors)
        setFormError('Default lineup could not be saved because one or more musicians are unavailable or ineligible. Your selections are preserved; review the highlighted slots or reload the latest band details.')
        requestFocus(firstSlotId !== null ? { type: 'slot', slotId: firstSlotId } : { type: 'notice' })
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const nextErrors = {}
        const remaining = []
        let firstSlotId = null

        for (const detail of details) {
          const match = /^assignments\.(\d+)\.(slotId|userId)$/.exec(detail.field)
          const targetSlot = match ? slots[Number(match[1])] : null
          if (targetSlot) {
            nextErrors[targetSlot.slotId] = detail.message
            firstSlotId ??= targetSlot.slotId
          } else if (detail.message) {
            remaining.push(detail.message)
          }
        }

        setSlotErrors(nextErrors)
        setFormError(remaining.join(' ') || (details.length ? null : 'Check the default lineup assignments and try again.'))
        requestFocus(firstSlotId !== null ? { type: 'slot', slotId: firstSlotId } : { type: 'notice' })
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        setFormError('The request was rejected. Your selections are still here; review them and try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPendingAction(null)
    }
  }

  async function submitClear() {
    if (clearMutation.locked && !clearMutation.isRetry()) return
    if (saveMutation.locked || disabled || submitting.current) return
    if (!band.defaultLineup && !clearMutation.isRetry()) return
    if (retryAt && Date.now() < retryAt) {
      notice.current?.focus()
      return
    }

    setFormError(null)
    setMessage(null)
    submitting.current = true
    setPendingAction('clear')
    const signal = lifetime.current.signal

    try {
      const saved = await clearDefaultLineup(clearMutation.request, band.bandId, { expectedVersion: version }, signal)
      if (signal.aborted) return
      clearMutation.complete()
      if (await cacheSavedBand(client, saved, signal)) {
        resetToBand(saved, 'Default lineup cleared.')
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (clearMutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        await onDenied?.(signal)
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        setFormError('We couldn’t clear the default lineup. Your current selections are preserved; try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPendingAction(null)
    }
  }

  const controlsDisabled = disabled || pending || anyLocked
  const defaultLineup = band.defaultLineup
  const invalidReasonBySlot = useMemo(() => {
    const map = new Map()
    for (const reason of defaultLineup?.invalidReasons ?? []) {
      if (!map.has(reason.slotId)) map.set(reason.slotId, reason)
    }
    return map
  }, [defaultLineup])

  const saveDisabled = controlsDisabled || (Boolean(defaultLineup?.isApplicable) && !dirty)

  return (
    <section className="band-default-lineup-section" aria-labelledby="default-lineup-heading">
      <h3 id="default-lineup-heading">Default lineup</h3>
      <p className="field-hint">
        Optional starting assignments for future event and rehearsal poll forms. Saving a default does not send invitations or change existing events.
      </p>

      {defaultLineup === null ? (
        <p className="default-lineup-status">
          No default lineup is saved. You can still create events and assign musicians per event.
        </p>
      ) : defaultLineup.isApplicable ? (
        <p className="default-lineup-status">
          <strong>Ready to apply.</strong> Every template slot has an eligible current band member assigned.
        </p>
      ) : (
        <div className="default-lineup-warning" role="status">
          <p>
            <strong>Needs repair (not applicable).</strong> This saved default cannot be applied until every template slot has an eligible current band member.
          </p>
          {defaultLineup.invalidReasons.length > 0 && (
            <ul>
              {defaultLineup.invalidReasons.map((reason, index) => (
                <li key={`${reason.code}-${reason.slotId}-${reason.userId ?? 'none'}-${index}`}>
                  {formatInvalidReason(reason, slotMap, instrumentMap, memberMap)}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      <form className="band-form" aria-label="Default lineup" onSubmit={submitSave} noValidate>
        {message && <p role="status">{message}</p>}
        {formError && <p ref={notice} role="alert" tabIndex="-1">{formError}</p>}
        <MutationRecovery
          mutation={saveMutation}
          pending={pendingAction === 'save'}
          onRetry={() => submitSave({ preventDefault() {} })}
          onReload={reloadLatest}
        />
        <MutationRecovery
          mutation={clearMutation}
          pending={pendingAction === 'clear'}
          onRetry={submitClear}
          onReload={reloadLatest}
        />

        <ol className="default-lineup-list">
          {slots.map((slot) => {
            const instrumentName = instrumentMap.get(slot.instrumentId) ?? 'Unknown instrument'
            const selectId = `default-lineup-slot-${slot.slotId}`
            const currentValue = assignments[slot.slotId] ?? ''
            const selectedElsewhere = new Set(
              slots
                .filter((other) => other.slotId !== slot.slotId)
                .map((other) => assignments[other.slotId])
                .filter(Boolean),
            )
            const eligibleOptions = sortedMembers.filter(
              (member) => member.instrumentIds.includes(slot.instrumentId) && !selectedElsewhere.has(String(member.userId)),
            )
            const hasEligibleCurrent = currentValue !== '' && eligibleOptions.some((member) => String(member.userId) === currentValue)
            let preservedOptionLabel = null
            if (currentValue !== '' && !hasEligibleCurrent) {
              const currentMember = memberMap.get(Number(currentValue))
              if (!currentMember) {
                preservedOptionLabel = `Unavailable member (User #${currentValue}) — no longer in band`
              } else if (!currentMember.instrumentIds.includes(slot.instrumentId)) {
                preservedOptionLabel = `${memberFullName(currentMember)} (@${currentMember.username}) — ineligible for ${instrumentName}`
              } else {
                preservedOptionLabel = `${memberFullName(currentMember)} (@${currentMember.username}) — already selected elsewhere`
              }
            }

            const serverReason = invalidReasonBySlot.get(slot.slotId)
            const showServerReason = Boolean(
              serverReason &&
              (assignments[slot.slotId] ?? '') === (serverAssignments[slot.slotId] ?? ''),
            )
            const fieldError = slotErrors[slot.slotId] ?? null
            const describedBy = [
              showServerReason ? `${selectId}-reason` : null,
              fieldError ? `${selectId}-error` : null,
            ].filter(Boolean).join(' ') || undefined

            return (
              <li key={slot.slotId} className="default-lineup-row">
                <div className="default-lineup-field">
                  <label htmlFor={selectId}>
                    {slot.label} <span className="default-lineup-instrument">({instrumentName})</span>
                  </label>
                  <select
                    ref={setSelectRef(slot.slotId)}
                    id={selectId}
                    value={currentValue}
                    disabled={controlsDisabled}
                    aria-invalid={Boolean(fieldError)}
                    aria-describedby={describedBy}
                    onChange={(event) => handleSelectionChange(slot.slotId, event.target.value)}
                  >
                    <option value="">
                      {eligibleOptions.length === 0 && !currentValue ? 'No eligible members available' : 'Select a musician'}
                    </option>
                    {preservedOptionLabel && (
                      <option value={currentValue}>{preservedOptionLabel}</option>
                    )}
                    {eligibleOptions.map((member) => (
                      <option key={member.userId} value={String(member.userId)}>
                        {memberFullName(member)} (@{member.username})
                      </option>
                    ))}
                  </select>
                  {showServerReason && (
                    <p id={`${selectId}-reason`} className="field-hint">
                      {formatSlotReason(serverReason, instrumentName, memberMap)}
                    </p>
                  )}
                  {fieldError && (
                    <p id={`${selectId}-error`} className="field-error">{fieldError}</p>
                  )}
                </div>
              </li>
            )
          })}
        </ol>

        <div className="form-actions">
          <button type="submit" disabled={saveDisabled}>
            {pendingAction === 'save' ? 'Saving default lineup…' : 'Save default lineup'}
          </button>
          <button
            type="button"
            disabled={pending || unresolved || (!dirty && !anyLocked && !formError)}
            onClick={cancelChanges}
          >
            Cancel default lineup
          </button>
          {defaultLineup !== null && (
            <button
              type="button"
              disabled={controlsDisabled}
              onClick={submitClear}
            >
              {pendingAction === 'clear' ? 'Clearing default…' : 'Clear default'}
            </button>
          )}
        </div>
        {pendingAction === 'save' && <p role="status">Saving default lineup…</p>}
        {pendingAction === 'clear' && <p role="status">Clearing default lineup…</p>}
      </form>
    </section>
  )
}

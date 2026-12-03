import { useEffect, useId, useRef, useState } from 'react'
import { AddCustomInstrument } from '../bands/AddCustomInstrument.jsx'
import { memberFullName } from '../bands/api.js'
import {
  applyDefaultLineupToSlots,
  createEmptyLineupSlot,
  describeSlotPendingChange,
  eligibleMembersForSlot,
  formatInvitationStatus,
  grandfatheredMemberForSlot,
  hasSelectedMusicians,
  isGrandfatheredAssignment,
  MAX_LINEUP_SLOTS,
  suggestLineupLabel,
} from './lineupForm.js'

function defaultFormatIssued(issued) {
  return `Currently issued: ${issued.firstName} ${issued.lastName} (@${issued.username}) — ${formatInvitationStatus(issued.status)}`
}

export function LineupEditor({
  band,
  bandVersion,
  slots,
  onSlotsChange,
  slotErrors = {},
  onClearSlotError,
  lineupError = null,
  disabled = false,
  showIssuedDetails = false,
  describePendingChange = describeSlotPendingChange,
  formatIssued = defaultFormatIssued,
  onCustomInstrumentSaved,
  onCustomUnresolvedChange,
  onDenied,
  onReloadLatest,
  slotRefs,
  description = 'Add or remove slots for this event without changing the band’s instrumentation. Up to 50 slots, including empty slots. Nothing is sent until you save.',
}) {
  const [confirmApplyOpen, setConfirmApplyOpen] = useState(false)
  const [statusMessage, setStatusMessage] = useState(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const focusTargetRef = useRef(null)
  const applyButtonRef = useRef(null)
  const applyDialogRef = useRef(null)
  const applyCancelRef = useRef(null)
  const addSlotButtonRef = useRef(null)
  const defaultHintId = useId()
  const applyTitleId = useId()
  const applyDescId = useId()

  const catalog = band.instruments ?? []
  const members = band.members ?? []
  const defaultLineup = band.defaultLineup ?? null
  const defaultApplicable = Boolean(defaultLineup?.isApplicable)

  const defaultHint = !defaultLineup
    ? 'No default lineup is saved for this band.'
    : !defaultApplicable
      ? 'The saved default lineup is currently invalid and must be repaired in Band settings before it can be applied.'
      : 'Copies saved default musicians into matching template slots locally. Extra custom slots stay empty.'

  useEffect(() => {
    if (!focusRequest) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (!target) return
    if (target.type === 'slot') slotRefs?.current?.get(`${target.key}:${target.part}`)?.focus()
    else if (target.type === 'add') addSlotButtonRef.current?.focus()
  }, [focusRequest, slotRefs])

  useEffect(() => {
    if (!confirmApplyOpen) return
    const element = applyDialogRef.current
    const previous = applyButtonRef.current
    element.showModal()
    applyCancelRef.current?.focus()
    return () => {
      element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [confirmApplyOpen])

  function requestFocus(target) {
    focusTargetRef.current = target
    setFocusRequest((value) => value + 1)
  }

  function setSlotRef(key, part) {
    const id = `${key}:${part}`
    return (node) => {
      if (!slotRefs?.current) return
      if (node) slotRefs.current.set(id, node)
      else slotRefs.current.delete(id)
    }
  }

  function handleInstrumentChange(slotKey, rawValue) {
    const selected = catalog.find((item) => String(item.instrumentId) === rawValue)
    const nextInstrumentId = Number(rawValue)
    onSlotsChange((current) => current.map((slot) => {
      if (slot.key !== slotKey) return slot
      const nextLabel = slot.labelEdited
        ? slot.label
        : selected
          ? suggestLineupLabel(current, slotKey, rawValue, selected.name)
          : ''
      let nextUserId = slot.userId
      if (nextUserId) {
        const member = members.find((item) => String(item.userId) === nextUserId)
        if (!member || !(member.instrumentIds ?? []).includes(nextInstrumentId)) {
          nextUserId = ''
        }
      }
      return { ...slot, instrumentId: rawValue, label: nextLabel, userId: nextUserId }
    }))
    onClearSlotError?.(slotKey, 'instrument')
    onClearSlotError?.(slotKey, 'user')
    setStatusMessage(null)
  }

  function handleLabelChange(slotKey, value) {
    onSlotsChange((current) => current.map((slot) =>
      slot.key !== slotKey ? slot : { ...slot, label: value, labelEdited: true },
    ))
    onClearSlotError?.(slotKey, 'label')
    setStatusMessage(null)
  }

  function handleMusicianChange(slotKey, value) {
    onSlotsChange((current) => current.map((slot) =>
      slot.key !== slotKey ? slot : { ...slot, userId: value },
    ))
    onClearSlotError?.(slotKey, 'user')
    setStatusMessage(null)
  }

  function handleAddSlot() {
    if (disabled || slots.length >= MAX_LINEUP_SLOTS) return
    const row = createEmptyLineupSlot()
    onSlotsChange((current) => [...current, row])
    setStatusMessage(null)
    requestFocus({ type: 'slot', key: row.key, part: 'instrument' })
  }

  function handleRemoveSlot(index) {
    if (disabled || slots.length <= 1) return
    const removed = slots[index]
    if (!removed) return
    const nextSlots = slots.filter((_, currentIndex) => currentIndex !== index)
    onSlotsChange(nextSlots)
    onClearSlotError?.(removed.key)
    onCustomUnresolvedChange?.(removed.key, false)
    setStatusMessage(null)
    const targetSlot = nextSlots[Math.min(index, nextSlots.length - 1)]
    if (targetSlot) requestFocus({ type: 'slot', key: targetSlot.key, part: 'instrument' })
    else requestFocus({ type: 'add' })
  }

  function applyDefault() {
    if (disabled || !defaultApplicable) return
    onSlotsChange((current) => applyDefaultLineupToSlots(current, defaultLineup, members))
    onClearSlotError?.(null, 'user')
    setConfirmApplyOpen(false)
    setStatusMessage('Default lineup applied locally. Nothing has been sent yet.')
  }

  function handleApplyDefaultClick() {
    if (disabled || !defaultApplicable) return
    if (hasSelectedMusicians(slots)) {
      setConfirmApplyOpen(true)
      return
    }
    applyDefault()
  }

  function handleCustomSaved(slotKey, result) {
    const { instrument, reused } = result
    const selectedId = String(instrument.instrumentId)
    onSlotsChange((current) => current.map((slot) => {
      if (slot.key !== slotKey) return slot
      const nextLabel = slot.labelEdited
        ? slot.label
        : suggestLineupLabel(current, slotKey, selectedId, instrument.name)
      let nextUserId = slot.userId
      if (nextUserId) {
        const member = members.find((item) => String(item.userId) === nextUserId)
        if (!member || !(member.instrumentIds ?? []).includes(instrument.instrumentId)) {
          nextUserId = ''
        }
      }
      return { ...slot, instrumentId: selectedId, label: nextLabel, userId: nextUserId }
    }))
    onClearSlotError?.(slotKey, 'instrument')
    onClearSlotError?.(slotKey, 'user')
    setStatusMessage(reused
      ? `“${instrument.name}” is already in the band catalog and has been selected.`
      : `Added “${instrument.name}” to the band catalog and selected it. This instrument is already saved and will remain available even if you cancel.`)
    onCustomInstrumentSaved?.({ ...result, slotKey })
  }

  return (
    <fieldset className="lineup-editor">
      <legend>Lineup</legend>
      <p className="field-hint">{description}</p>

      <div className="lineup-default-actions">
        <button
          ref={applyButtonRef}
          type="button"
          disabled={disabled || !defaultApplicable}
          aria-describedby={defaultHintId}
          onClick={handleApplyDefaultClick}
        >
          Apply default lineup
        </button>
        <p id={defaultHintId} className="field-hint">{defaultHint}</p>
      </div>

      {lineupError && <p className="field-error" role="alert">{lineupError}</p>}
      {statusMessage && <p className="field-hint" role="status">{statusMessage}</p>}

      <ol className="instrumentation-list lineup-slot-list">
        {slots.map((slot, index) => {
          const errors = slotErrors[slot.key] ?? {}
          const instrumentFieldId = `lineup-slot-${slot.key}-instrument`
          const labelFieldId = `lineup-slot-${slot.key}-label`
          const musicianFieldId = `lineup-slot-${slot.key}-musician`
          const eligibleMembers = eligibleMembersForSlot(members, slots, slot)
          const grandfatheredMember = grandfatheredMemberForSlot(members, slots, slot)
          const grandfathered = isGrandfatheredAssignment(slot, members)
          const pendingChange = showIssuedDetails ? describePendingChange(slot, members, catalog) : null
          const rowName = slot.label.trim() || `slot ${index + 1}`

          return (
            <li key={slot.key} className={`instrumentation-row lineup-slot-row${pendingChange ? ' lineup-slot-changed' : ''}`}>
              <div className="instrumentation-field">
                <label htmlFor={instrumentFieldId}>Slot {index + 1} instrument</label>
                <select
                  ref={setSlotRef(slot.key, 'instrument')}
                  id={instrumentFieldId}
                  value={slot.instrumentId}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.instrument)}
                  aria-describedby={errors.instrument ? `${instrumentFieldId}-error` : undefined}
                  onChange={(event) => handleInstrumentChange(slot.key, event.target.value)}
                >
                  <option value="">Choose an instrument</option>
                  {catalog.map((instrument) => (
                    <option key={instrument.instrumentId} value={String(instrument.instrumentId)}>
                      {instrument.name}
                    </option>
                  ))}
                </select>
                {errors.instrument && <p id={`${instrumentFieldId}-error`} className="field-error">{errors.instrument}</p>}
                <div className="instrumentation-custom-action">
                  <AddCustomInstrument
                    bandId={band.bandId}
                    expectedVersion={bandVersion}
                    existingInstruments={catalog}
                    disabled={disabled}
                    ariaLabel={`Add custom instrument for slot ${index + 1}`}
                    onSaved={(result) => handleCustomSaved(slot.key, result)}
                    onDenied={onDenied}
                    onReloadLatest={onReloadLatest}
                    onUnresolvedChange={(unresolved) => onCustomUnresolvedChange?.(slot.key, unresolved)}
                  />
                </div>
              </div>

              <div className="instrumentation-field">
                <label htmlFor={labelFieldId}>Slot {index + 1} label</label>
                <input
                  ref={setSlotRef(slot.key, 'label')}
                  id={labelFieldId}
                  value={slot.label}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.label)}
                  aria-describedby={errors.label ? `${labelFieldId}-error` : undefined}
                  onChange={(event) => handleLabelChange(slot.key, event.target.value)}
                />
                {errors.label && <p id={`${labelFieldId}-error`} className="field-error">{errors.label}</p>}
              </div>

              <div className="instrumentation-field">
                <label htmlFor={musicianFieldId}>Slot {index + 1} musician</label>
                <select
                  ref={setSlotRef(slot.key, 'user')}
                  id={musicianFieldId}
                  value={slot.userId}
                  disabled={disabled || !slot.instrumentId}
                  aria-invalid={Boolean(errors.user)}
                  aria-describedby={errors.user ? `${musicianFieldId}-error` : undefined}
                  onChange={(event) => handleMusicianChange(slot.key, event.target.value)}
                >
                  <option value="">Unassigned (empty slot)</option>
                  {grandfatheredMember && (
                    <option value={String(grandfatheredMember.userId)}>
                      {memberFullName(grandfatheredMember)} (@{grandfatheredMember.username}) — Grandfathered
                    </option>
                  )}
                  {eligibleMembers.map((member) => (
                    <option key={member.userId} value={String(member.userId)}>
                      {memberFullName(member)} (@{member.username})
                    </option>
                  ))}
                </select>
                {slot.instrumentId && eligibleMembers.length === 0 && !grandfatheredMember && !slot.userId && (
                  <p className="field-hint">No eligible available members for this instrument.</p>
                )}
                {errors.user && <p id={`${musicianFieldId}-error`} className="field-error">{errors.user}</p>}
              </div>

              <div className="instrumentation-row-actions">
                <button
                  ref={setSlotRef(slot.key, 'remove')}
                  type="button"
                  disabled={disabled || slots.length <= 1}
                  aria-label={`Remove ${rowName}`}
                  onClick={() => handleRemoveSlot(index)}
                >
                  Remove
                </button>
              </div>

              {showIssuedDetails && (slot.issuedInvitation || grandfathered || pendingChange) && (
                <div className="lineup-slot-meta">
                  {slot.issuedInvitation && (
                    <p className="field-hint lineup-slot-issued">
                      {formatIssued(slot.issuedInvitation)}
                    </p>
                  )}
                  {grandfathered && (
                    <p className="field-hint lineup-slot-grandfathered">
                      Grandfathered assignment: no longer eligible for this instrument, but stays assigned unless replaced or moved.
                    </p>
                  )}
                  {pendingChange && (
                    <p className="lineup-slot-pending">{pendingChange}</p>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ol>

      <div className="instrumentation-actions">
        <button
          ref={addSlotButtonRef}
          type="button"
          disabled={disabled || slots.length >= MAX_LINEUP_SLOTS}
          onClick={handleAddSlot}
        >
          Add slot
        </button>
        <p className="field-hint">
          {slots.length >= MAX_LINEUP_SLOTS
            ? `Maximum of ${MAX_LINEUP_SLOTS} slots reached, including empty slots.`
            : `${slots.length} of ${MAX_LINEUP_SLOTS} slots used (at least 1 required).`}
        </p>
      </div>

      {confirmApplyOpen && (
        <dialog
          ref={applyDialogRef}
          className="lineup-apply-dialog"
          aria-labelledby={applyTitleId}
          aria-describedby={applyDescId}
          onCancel={(event) => {
            event.preventDefault()
            setConfirmApplyOpen(false)
          }}
        >
          <h2 id={applyTitleId}>Overwrite current musician selections?</h2>
          <p id={applyDescId}>
            Applying the default lineup will replace your current local musician selections for matching template slots and leave extra custom slots empty. Nothing will be sent yet.
          </p>
          <div className="form-actions">
            <button type="button" onClick={applyDefault}>Apply default</button>
            <button ref={applyCancelRef} type="button" onClick={() => setConfirmApplyOpen(false)}>Cancel</button>
          </div>
        </dialog>
      )}
    </fieldset>
  )
}

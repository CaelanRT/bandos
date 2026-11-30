import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { AddCustomInstrument } from './AddCustomInstrument.jsx'
import { memberFullName, updateBandMember } from './api.js'
import { cacheSavedBand, checkBand, clearBandResources, removeBandAccess } from './queries.js'

function normalizedIds(ids) {
  return [...new Set(ids)].sort((a, b) => a - b)
}

function sameInstrumentSet(a, b) {
  const left = normalizedIds(a)
  const right = normalizedIds(b)
  return left.length === right.length && left.every((id, index) => id === right[index])
}

export function MemberEligibilityEditor({ band, member, onSaved, onCancel, onDenied }) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const [version, setVersion] = useState(band.version)
  const [selectedInstrumentIds, setSelectedInstrumentIds] = useState(() => [...member.instrumentIds])
  const [instrumentError, setInstrumentError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [memberMissing, setMemberMissing] = useState(false)
  const [message, setMessage] = useState(null)
  const [pending, setPending] = useState(false)
  const [reloading, setReloading] = useState(false)
  const [customUnresolved, setCustomUnresolved] = useState(false)
  const [retryAt, setRetryAt] = useState(null)
  const [focusRequest, setFocusRequest] = useState(0)

  const fieldsetId = useId()
  const fieldset = useRef(null)
  const notice = useRef(null)
  const focusTarget = useRef('fieldset')
  const submitting = useRef(false)
  const lifetime = useRef(null)
  const currentBlocker = useRef(null)

  const catalog = band.instruments ?? []
  const validInstrumentIds = new Set(catalog.map((item) => item.instrumentId))
  const dirty = !sameInstrumentSet(selectedInstrumentIds, member.instrumentIds)
  const unresolved = mutation.unresolved || customUnresolved
  const { blocker } = useUnsavedNavigation(dirty || unresolved)

  useEffect(() => { currentBlocker.current = blocker }, [blocker])
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => {
    fieldset.current?.focus()
  }, [])
  useEffect(() => {
    if (!focusRequest || pending) return
    if (focusTarget.current === 'notice') notice.current?.focus()
    else fieldset.current?.focus()
  }, [focusRequest, pending])
  useEffect(() => {
    if (formError && focusTarget.current === 'notice') notice.current?.focus()
  }, [formError])

  if (!dirty && !pending && !mutation.locked && !customUnresolved &&
      (version !== band.version || !sameInstrumentSet(selectedInstrumentIds, member.instrumentIds))) {
    setVersion(band.version)
    setSelectedInstrumentIds([...member.instrumentIds])
  }

  function requestFocus(target) {
    focusTarget.current = target
    setFocusRequest((value) => value + 1)
  }

  function toggleInstrument(instrumentId) {
    setSelectedInstrumentIds((current) => (
      current.includes(instrumentId)
        ? current.filter((id) => id !== instrumentId)
        : [...current, instrumentId]
    ))
    setInstrumentError(null)
    setFormError(null)
  }

  async function reloadLatest() {
    setReloading(true)
    try {
      const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
      if (lifetime.current.signal.aborted) throw new Error('Closed')
      if (!latest) return
      const freshMember = latest.members.find((item) => item.userId === member.userId)
      if (!freshMember) {
        onCancel?.({ message: `${memberFullName(member)} is no longer in this band.` })
        return
      }
      setVersion(latest.version)
      setSelectedInstrumentIds([...freshMember.instrumentIds])
      setInstrumentError(null)
      setFormError(null)
      setMemberMissing(false)
      setMessage(null)
    } finally {
      if (!lifetime.current.signal.aborted) setReloading(false)
    }
  }

  function handleCustomInstrumentSaved({ instrument, band: savedBand, reused }) {
    setVersion(savedBand.version)
    setSelectedInstrumentIds((current) => (
      current.includes(instrument.instrumentId) ? current : [...current, instrument.instrumentId]
    ))
    setInstrumentError(null)
    setFormError(null)
    setMessage(reused
      ? `${instrument.name} is already in this band’s catalog and has been selected.`
      : `${instrument.name} added to this band’s catalog and selected. It stays in this band’s catalog even if you cancel this form.`)
  }

  async function handleDenied(signal) {
    await clearBandResources(client, band.bandId, signal)
    if (signal.aborted) return
    if (currentBlocker.current.state === 'blocked') currentBlocker.current.reset()
    await onDenied?.(signal)
  }

  async function submit(event) {
    event.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current) return
    if (retryAt && Date.now() < retryAt) { notice.current?.focus(); return }

    const instrumentIds = [...new Set(selectedInstrumentIds)].filter((id) => validInstrumentIds.has(id))
    if (!mutation.isRetry()) {
      setInstrumentError(null)
      setFormError(null)
      setMemberMissing(false)
      setMessage(null)
    }

    submitting.current = true
    setPending(true)
    const signal = lifetime.current.signal
    try {
      const { member: savedMember, band: savedBand } = await updateBandMember(
        mutation.request,
        band.bandId,
        member.userId,
        { instrumentIds, expectedVersion: version },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      if (await cacheSavedBand(client, savedBand, signal)) {
        if (currentBlocker.current.state === 'blocked') currentBlocker.current.proceed()
        onSaved?.({ member: savedMember, band: savedBand })
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        await handleDenied(signal)
      } else if (error.code === 'USER_NOT_FOUND') {
        setMemberMissing(true)
        setFormError(`${memberFullName(member)} is no longer in this band. Reload to view the latest roster.`)
        requestFocus('notice')
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const instrErr = details
          .filter((detail) => detail.field === 'instrumentIds' || detail.field?.startsWith('instrumentIds.'))
          .map((detail) => detail.message)
          .filter(Boolean)
          .join(' ') || null
        const remaining = details
          .filter((detail) => detail.field !== 'instrumentIds' && !detail.field?.startsWith('instrumentIds.') && detail.message)
          .map((detail) => detail.message)
        setInstrumentError(instrErr)
        setFormError(remaining.join(' ') || (instrErr ? null : 'Check the selected instruments and try again.'))
        requestFocus(instrErr ? 'fieldset' : 'notice')
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        focusTarget.current = 'notice'
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        focusTarget.current = 'notice'
        setFormError('We couldn’t update instrument eligibility. Your selections are still here; try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  const controlsDisabled = pending || mutation.locked || reloading
  const fullName = memberFullName(member)
  return (
    <form className="band-form member-eligibility-form" aria-label={`Edit instruments for ${fullName}`} onSubmit={submit} noValidate>
      {message && <p role="status">{message}</p>}
      {formError && (
        <div ref={notice} role="alert" tabIndex="-1">
          <p>{formError}</p>
          {memberMissing && (
            <button type="button" disabled={reloading} onClick={() => void reloadLatest()}>
              {reloading ? 'Reloading…' : 'Reload roster'}
            </button>
          )}
        </div>
      )}
      <MutationRecovery
        mutation={mutation}
        pending={pending}
        onRetry={() => submit({ preventDefault() {} })}
        onReload={reloadLatest}
      />
      <fieldset
        ref={fieldset}
        tabIndex="-1"
        className="band-leader-instruments"
        aria-invalid={Boolean(instrumentError)}
        aria-describedby={`${fieldsetId}-hint${instrumentError ? ` ${fieldsetId}-error` : ''}`}
      >
        <legend>Eligible instruments for {fullName}</legend>
        <p id={`${fieldsetId}-hint`} className="field-hint">
          Changes apply to future event and poll assignments and default lineup eligibility. Existing issued event assignments remain unchanged. Uncheck all instruments to clear eligibility.
        </p>
        {instrumentError && <p id={`${fieldsetId}-error`} className="field-error" role="alert">{instrumentError}</p>}
        {catalog.length > 0 && (
          <div className="leader-instrument-list">
            {catalog.map((instrument) => {
              const checkboxId = `${fieldsetId}-instrument-${instrument.instrumentId}`
              return (
                <label key={instrument.instrumentId} className="leader-instrument-option" htmlFor={checkboxId}>
                  <input
                    id={checkboxId}
                    type="checkbox"
                    checked={selectedInstrumentIds.includes(instrument.instrumentId)}
                    disabled={controlsDisabled}
                    onChange={() => toggleInstrument(instrument.instrumentId)}
                  />
                  <span>{instrument.name}</span>
                </label>
              )
            })}
          </div>
        )}
        <div className="instrumentation-custom-action">
          <AddCustomInstrument
            bandId={band.bandId}
            expectedVersion={version}
            existingInstruments={catalog}
            disabled={controlsDisabled}
            ariaLabel={`Add custom instrument for ${fullName}`}
            onSaved={handleCustomInstrumentSaved}
            onDenied={handleDenied}
            onReloadLatest={reloadLatest}
            onUnresolvedChange={setCustomUnresolved}
          />
        </div>
      </fieldset>
      <div className="form-actions">
        <button type="submit" disabled={controlsDisabled}>
          {pending ? 'Saving instruments…' : 'Save instruments'}
        </button>
        <button type="button" disabled={pending || unresolved || reloading} onClick={() => onCancel?.()}>
          Cancel
        </button>
      </div>
      {pending && <p role="status">Saving instruments…</p>}
      <UnsavedNavigationDialog unresolved={unresolved} pending={pending} blocker={blocker} />
    </form>
  )
}

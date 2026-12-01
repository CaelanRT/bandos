import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useEffect, useRef, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { composeValidators, maxLength, required } from '../../utils/validation.js'
import { AddCustomInstrument } from './AddCustomInstrument.jsx'
import { addBandMember } from './api.js'
import { cacheSavedBand, checkBand, checkBands, clearBandResources, removeBandAccess } from './queries.js'
import { useCreationIntent } from './useCreationIntent.js'

const validateUsername = composeValidators(required('Enter a username.'),
  (value) => value.length < 3 ? 'Use at least 3 characters.' : undefined, maxLength(50))

export function AddBandMember({ band, suppressPermissionNotice = false }) {
  const creationIntent = useCreationIntent()
  const location = useLocation()
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const leader = band.currentUserRole === 'leader' && !band.managementDenied
  const [previousLeader, setPreviousLeader] = useState(leader)
  const [version, setVersion] = useState(band.version)
  const [username, setUsername] = useState('')
  const [selectedInstrumentIds, setSelectedInstrumentIds] = useState([])
  const [touched, setTouched] = useState(false)
  const [fieldError, setFieldError] = useState(null)
  const [instrumentError, setInstrumentError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [message, setMessage] = useState(null)
  const [pending, setPending] = useState(false)
  const [customUnresolved, setCustomUnresolved] = useState(false)
  const [permission, setPermission] = useState(null)
  const [retryAt, setRetryAt] = useState(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const appliedFocusRequest = useRef(null)
  const focusTarget = useRef('username')
  const input = useRef(null)
  const instrumentFieldset = useRef(null)
  const notice = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)
  const currentBlocker = useRef(null)

  const catalog = band.instruments ?? []
  const validInstrumentIds = new Set(catalog.map((item) => item.instrumentId))
  const permitted = leader && !permission
  const dirty = username !== '' || selectedInstrumentIds.length > 0
  const unresolved = mutation.unresolved || customUnresolved
  const { blocker } = useUnsavedNavigation(permitted && (dirty || unresolved))

  useEffect(() => { currentBlocker.current = blocker }, [blocker])
  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  if (!dirty && !pending && !mutation.locked && !customUnresolved && version !== band.version) setVersion(band.version)
  if (previousLeader !== leader) {
    setPreviousLeader(leader)
  }
  if (previousLeader && !leader) {
    setUsername('')
    setSelectedInstrumentIds([])
    setTouched(false)
    setFieldError(null)
    setInstrumentError(null)
    setFormError(null)
    if (!suppressPermissionNotice) setMessage('Your permissions changed. Only leaders can add members.')
  }
  useEffect(() => {
    if (!permitted && blocker.state === 'blocked') blocker.reset()
  }, [permitted, blocker])
  // Wait for marker removal so the shell's route focus completes before the handoff.
  useEffect(() => {
    if (location.state?.openAddMember === true) return
    if (permitted && !pending && (creationIntent || focusRequest) && appliedFocusRequest.current !== focusRequest) {
      const target = focusRequest ? focusTarget.current : 'username'
      const timer = setTimeout(() => {
        if (target === 'instruments') instrumentFieldset.current?.focus()
        else if (target === 'notice') notice.current?.focus()
        else input.current?.focus()
        appliedFocusRequest.current = focusRequest
      }, 0)
      return () => clearTimeout(timer)
    }
  }, [creationIntent, permitted, pending, focusRequest, location.key, location.state?.openAddMember])
  useEffect(() => { if (formError && focusTarget.current === 'notice') notice.current?.focus() }, [formError])

  function requestFocus(target) {
    focusTarget.current = target
    setFocusRequest((value) => value + 1)
  }

  function clear() {
    setUsername('')
    setSelectedInstrumentIds([])
    setTouched(false)
    setFieldError(null)
    setInstrumentError(null)
    setFormError(null)
    requestFocus('username')
  }

  function toggleInstrument(instrumentId) {
    setSelectedInstrumentIds((current) => {
      const next = current.includes(instrumentId)
        ? current.filter((id) => id !== instrumentId)
        : [...current, instrumentId]
      if (instrumentError && next.length > 0) setInstrumentError(null)
      return next
    })
  }

  async function refreshPermission(signal = lifetime.current.signal, activity = false) {
    setPermission('checking')
    const results = await Promise.allSettled([
      checkBand(client, authenticatedRequest, band.bandId, signal, activity),
      checkBands(client, authenticatedRequest, signal, activity),
    ])
    if (!signal.aborted) setPermission(results.every((result) => result.status === 'fulfilled') ? null : 'failed')
  }

  async function handleDenied(signal) {
    await clearBandResources(client, band.bandId, signal)
    if (signal.aborted) return
    setPermission('checking')
    clear()
    setMessage('Your permissions changed. Only leaders can add members.')
    if (currentBlocker.current.state === 'blocked') currentBlocker.current.reset()
    await refreshPermission(signal)
  }

  async function reloadLatest() {
    const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (latest) {
      setVersion(latest.version)
      clear()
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
      : `${instrument.name} added to this band’s catalog and selected. It stays in this band’s catalog even if you clear or leave this form.`)
  }

  async function submit(event) {
    event.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (!permitted || submitting.current) return
    if (retryAt && Date.now() < retryAt) { notice.current?.focus(); return }
    const normalized = username.trim()
    const instrumentIds = [...new Set(selectedInstrumentIds)].filter((id) => validInstrumentIds.has(id))
    if (!mutation.isRetry()) {
      const usernameErr = validateUsername(normalized)
      const instrErr = instrumentIds.length === 0 ? 'Select at least one instrument.' : null
      setTouched(true)
      setFieldError(usernameErr)
      setInstrumentError(instrErr)
      setFormError(null)
      setMessage(null)
      if (usernameErr) { input.current?.focus(); return }
      if (instrErr) { instrumentFieldset.current?.focus(); return }
    }
    submitting.current = true
    setPending(true)
    const signal = lifetime.current.signal
    try {
      const { member, band: savedBand } = await addBandMember(
        mutation.request,
        band.bandId,
        { username: normalized, instrumentIds, expectedVersion: version },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      if (await cacheSavedBand(client, savedBand, signal)) {
        setVersion(savedBand.version)
        clear()
        setMessage(`@${member.username} added to the band.`)
        if (currentBlocker.current.state === 'blocked') currentBlocker.current.proceed()
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        await handleDenied(signal)
      } else if (error.code === 'USER_NOT_FOUND' || error.code === 'MEMBER_ALREADY_EXISTS' || error.code === 'USER_ALREADY_IN_BAND') {
        setFieldError(error.code === 'USER_NOT_FOUND'
          ? 'No active verified account found with that username.'
          : 'That person is already in this band.')
        requestFocus('username')
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const usernameErr = details.find((detail) => detail.field === 'username')?.message ?? null
        const instrErr = details
          .filter((detail) => detail.field === 'instrumentIds' || detail.field?.startsWith('instrumentIds.'))
          .map((detail) => detail.message)
          .filter(Boolean)
          .join(' ') || null
        const remaining = details
          .filter((detail) => detail.field !== 'username' && detail.field !== 'instrumentIds' && !detail.field?.startsWith('instrumentIds.') && detail.message)
          .map((detail) => detail.message)
        setFieldError(usernameErr)
        setInstrumentError(instrErr)
        setFormError(remaining.join(' ') || (usernameErr || instrErr ? null : 'Check the member details and try again.'))
        if (usernameErr) requestFocus('username')
        else if (instrErr) requestFocus('instruments')
        else requestFocus('notice')
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        focusTarget.current = 'notice'
        setFormError(error.retryAt ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.` :
          'Too many attempts. Please wait before trying again.')
      } else {
        focusTarget.current = 'notice'
        setFormError('The request was rejected. Review your details and try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  const controlsDisabled = pending || mutation.locked
  return <>
    {message && <p className="member-add-notice" role="status">{message}</p>}
    {permission === 'checking' && <p role="status">Checking your permissions…</p>}
    {permission === 'failed' && <div role="alert">
      <p>We couldn’t check your permissions.</p>
      <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>
    </div>}
    {permitted && <form className="band-form member-add-form" aria-label="Add member" onSubmit={submit} noValidate>
      {formError && <p ref={notice} role="alert" tabIndex="-1">{formError}</p>}
      <MutationRecovery mutation={mutation} pending={pending} onRetry={() => submit({ preventDefault() {} })} onReload={reloadLatest} />
      <label htmlFor="member-username">Add band member or user</label>
      <div className="member-add-row">
        <input ref={input} id="member-username" name="username" value={username} disabled={controlsDisabled}
          autoCapitalize="none" autoComplete="off" spellCheck={false}
          aria-invalid={Boolean(fieldError)} aria-describedby={`member-username-hint${fieldError ? ' member-username-error' : ''}`}
          onBlur={() => { setTouched(true); setFieldError(validateUsername(username.trim())) }}
          onChange={(event) => {
            setUsername(event.target.value)
            if (touched) setFieldError(validateUsername(event.target.value.trim()))
          }} />
      </div>
      <p id="member-username-hint">They need an active, verified BandOS account. Enter their username without @ (3–50 characters).</p>
      {fieldError && <p id="member-username-error">{fieldError}</p>}

      <fieldset ref={instrumentFieldset} tabIndex="-1" className="band-leader-instruments"
        aria-invalid={Boolean(instrumentError)}
        aria-describedby={`member-instruments-hint${instrumentError ? ' member-instruments-error' : ''}`}>
        <legend>Eligible instruments</legend>
        <p id="member-instruments-hint" className="field-hint">
          Select at least one instrument from this band’s catalog for the new member.
        </p>
        {instrumentError && <p id="member-instruments-error" className="field-error" role="alert">{instrumentError}</p>}
        {catalog.length > 0 && <div className="leader-instrument-list">
          {catalog.map((instrument) => {
            const checkboxId = `add-member-instrument-${instrument.instrumentId}`
            return <label key={instrument.instrumentId} className="leader-instrument-option" htmlFor={checkboxId}>
              <input id={checkboxId} type="checkbox"
                checked={selectedInstrumentIds.includes(instrument.instrumentId)}
                disabled={controlsDisabled}
                onChange={() => toggleInstrument(instrument.instrumentId)} />
              <span>{instrument.name}</span>
            </label>
          })}
        </div>}
        <div className="instrumentation-custom-action">
          <AddCustomInstrument
            bandId={band.bandId}
            expectedVersion={version}
            existingInstruments={catalog}
            disabled={controlsDisabled}
            onSaved={handleCustomInstrumentSaved}
            onDenied={handleDenied}
            onReloadLatest={reloadLatest}
            onUnresolvedChange={setCustomUnresolved}
          />
        </div>
      </fieldset>

      <div className="form-actions">
        <button type="submit" disabled={controlsDisabled}>{pending ? 'Adding member…' : 'Add member'}</button>
      </div>
      {pending && <p role="status">Adding member…</p>}
    </form>}
    <UnsavedNavigationDialog unresolved={unresolved} pending={pending} blocker={blocker} />
  </>
}

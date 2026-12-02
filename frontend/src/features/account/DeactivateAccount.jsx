import { userActivityRequest } from '../../app/activityQueries.js'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useSession } from '../../app/sessionContext.js'
import { deactivateAccount, readProfile } from './profile.js'

export function DeactivateAccount({ user, disabled, setPending, onUnresolvedChange }) {
  const { authenticatedRequest, finishDeactivation, updateCurrentUser } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  useEffect(() => { onUnresolvedChange(mutation.unresolved) }, [mutation.unresolved, onUnresolvedChange])
  const [open, setOpen] = useState(false)
  const [password, setPassword] = useState('')
  const [passwordError, setPasswordError] = useState(null)
  const [error, setError] = useState(null)
  const [blockingBands, setBlockingBands] = useState([])
  const [retryAt, setRetryAt] = useState(null)
  const [busy, setBusy] = useState(false)
  const dialog = useRef(null)
  const trigger = useRef(null)
  const passwordInput = useRef(null)
  const passwordErrorMessage = useRef(null)
  const errorNotice = useRef(null)
  const blockerNotice = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => {
    if (!open) return
    const element = dialog.current
    const previous = trigger.current
    element.showModal()
    passwordInput.current?.focus()
    return () => {
      element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [open])
  useEffect(() => {
    if (passwordError && passwordError !== 'Enter your current password.') passwordErrorMessage.current?.focus()
  }, [passwordError])
  useEffect(() => {
    if (error) errorNotice.current?.focus()
  }, [error])
  useEffect(() => {
    if (blockingBands.length > 0) blockerNotice.current?.focus()
  }, [blockingBands])

  function close() {
    if (submitting.current || busy) return
    setOpen(false)
    if (!mutation.locked) setPassword('')
    setPasswordError(null)
    setError(null)
    setBlockingBands([])
    setRetryAt(null)
  }

  async function reloadLatest() {
    const latest = await readProfile(userActivityRequest(authenticatedRequest), lifetime.current.signal)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    updateCurrentUser(latest)
    setPassword('')
    setPasswordError(null)
    setError(null)
    setBlockingBands([])
    setRetryAt(null)
    setOpen(false)
  }

  async function confirm(event) {
    event.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || disabled || busy) return
    if (retryAt && Date.now() < retryAt) {
      errorNotice.current?.focus()
      return
    }
    if (typeof password !== 'string' || password.length === 0) {
      setPasswordError('Enter your current password.')
      passwordInput.current?.focus()
      return
    }
    submitting.current = true
    setBusy(true)
    setPending(true)
    setPasswordError(null)
    setError(null)
    setBlockingBands([])
    const signal = lifetime.current.signal
    try {
      await deactivateAccount(mutation.request, { expectedVersion: user.version, password }, signal)
      if (signal.aborted) return
      mutation.complete()
      setPassword('')
      finishDeactivation()
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(failure)) return
      if (failure.code === 'LEADERSHIP_TRANSFER_REQUIRED') {
        const bands = failure.details?.bands ?? []
        if (bands.length > 0) {
          setBlockingBands([...bands])
        } else {
          setError('Transfer ownership or delete the bands you lead before deactivating your account.')
        }
      } else if (['INVALID_CREDENTIALS', 'CURRENT_PASSWORD_INCORRECT'].includes(failure.code)) {
        setPasswordError('That password is incorrect. Try again.')
      } else if (failure.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(failure.retryAt ?? null)
        setError(failure.retryAt
          ? `Too many attempts. Try again after ${new Date(failure.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else if (failure.code === 'VALIDATION_ERROR') {
        const details = failure.details ?? []
        const passwordDetail = details.find((detail) => detail.field === 'password')?.message
        if (passwordDetail) {
          setPasswordError(passwordDetail)
        } else {
          setError(details.map((detail) => detail.message).join(' ') || 'Check your password and try again.')
        }
      } else {
        setError('The request was rejected. Please review it and try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) {
        setBusy(false)
        setPending(false)
      }
    }
  }

  return <section className="account-deactivation" aria-labelledby="deactivate-heading">
    <h2 id="deactivate-heading">Deactivate account</h2>
    <button className="account-deactivation-trigger" ref={trigger} type="button" disabled={disabled} onClick={() => setOpen(true)}>Deactivate account</button>
    {open && <dialog className="account-deactivation-dialog" ref={dialog} aria-labelledby="deactivate-title" aria-describedby="deactivate-description"
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={(event) => { event.preventDefault(); close() }}>
      <h2 id="deactivate-title">Deactivate @{user.username}?</h2>
      <p id="deactivate-description">Your access will end on all devices, and your current band memberships, upcoming event assignments, and open-poll participation will be removed. Historical band, event, and closed-poll records will remain. Bands you lead are not deleted automatically.</p>
      <form className="band-form account-deactivation-form" onSubmit={confirm} noValidate>
        <label htmlFor="deactivate-password">Current password</label>
        <input ref={passwordInput} id="deactivate-password" type="password" autoComplete="current-password"
          value={password} disabled={busy || mutation.locked}
          aria-invalid={Boolean(passwordError)} aria-describedby={passwordError ? 'deactivate-password-error' : undefined}
          onChange={(event) => { setPassword(event.target.value); setPasswordError(null) }} />
        {passwordError && <p id="deactivate-password-error" className="account-field-error" ref={passwordErrorMessage} role="alert" tabIndex="-1">{passwordError}</p>}
        {blockingBands.length > 0 && <div className="account-deactivation-blockers" ref={blockerNotice} role="alert" tabIndex="-1">
          <p>Transfer ownership or delete the bands you lead before deactivating your account. Bands are not deleted automatically.</p>
          <ul>
            {blockingBands.map((band) => <li key={band.bandId}>
              <span>{band.name}</span>{' '}
              <Link to={`/bands/${band.bandId}/settings`} onClick={close}>Open {band.name} settings</Link>
            </li>)}
          </ul>
        </div>}
        {error && <p ref={errorNotice} role="alert" tabIndex="-1">{error}</p>}
        {busy && <p role="status">Deactivating account…</p>}
        <MutationRecovery mutation={mutation} pending={busy} onRetry={() => confirm({ preventDefault() {} })} onReload={reloadLatest} />
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={close}>Cancel</button>
          <button className="account-deactivation-confirm" type="submit" disabled={mutation.locked || busy}>Deactivate account</button>
        </div>
      </form>
    </dialog>}
  </section>
}

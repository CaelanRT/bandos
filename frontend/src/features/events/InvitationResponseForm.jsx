import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { removeBandAccess } from '../bands/queries.js'
import { respondToInvitation } from './api.js'
import { formatInvitationStatus } from './lineupForm.js'
import { cacheDeletedEvent, cacheUpdatedEvent, reloadEvent } from './queries.js'

const MAX_DECLINE_REASON_LENGTH = 1000

export function InvitationResponseForm({ bandId, event, ownSlot, ownInvitation, onEventStarted, onNotice }) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const headingId = useId()
  const statusErrorId = useId()
  const reasonId = useId()
  const reasonHintId = useId()
  const reasonErrorId = useId()

  const [loadedVersion, setLoadedVersion] = useState(event.version)
  const [savedStatus, setSavedStatus] = useState(ownInvitation.status)
  const [savedReason, setSavedReason] = useState(ownInvitation.declineReason ?? '')
  const [status, setStatus] = useState(() => ownInvitation.status === 'pending' ? '' : ownInvitation.status)
  const [declineReason, setDeclineReason] = useState(() => ownInvitation.status === 'declined' ? (ownInvitation.declineReason ?? '') : '')
  const [errors, setErrors] = useState({})
  const [formError, setFormError] = useState(null)
  const [statusNotice, setStatusNotice] = useState(null)
  const [pending, setPending] = useState(false)

  const acceptRef = useRef(null)
  const reasonRef = useRef(null)
  const errorNoticeRef = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)
  const lastSubmissionRef = useRef(null)

  const initialStatus = savedStatus === 'pending' ? '' : savedStatus
  const initialReason = savedStatus === 'declined' ? savedReason : ''
  const dirty = status !== initialStatus || (status === 'declined' && declineReason !== initialReason)
  const { blocker, allowNavigation } = useUnsavedNavigation(dirty || pending || mutation.unresolved)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (formError) errorNoticeRef.current?.focus()
  }, [formError])

  const serverStatus = ownInvitation.status
  const serverReason = ownInvitation.declineReason ?? ''
  if (!dirty && !pending && !mutation.locked &&
      (event.version !== loadedVersion || serverStatus !== savedStatus || serverReason !== savedReason)) {
    setLoadedVersion(event.version)
    setSavedStatus(serverStatus)
    setSavedReason(serverReason)
    setStatus(serverStatus === 'pending' ? '' : serverStatus)
    setDeclineReason(serverStatus === 'declined' ? serverReason : '')
    setErrors({})
  }

  function selectStatus(nextStatus) {
    setStatus(nextStatus)
    setFormError(null)
    setStatusNotice(null)
    onNotice?.(null)
    setErrors((current) => {
      if (!current.status && !(nextStatus === 'accepted' && current.declineReason)) return current
      const next = { ...current }
      delete next.status
      if (nextStatus === 'accepted') delete next.declineReason
      return next
    })
  }

  function changeDeclineReason(value) {
    setDeclineReason(value)
    setFormError(null)
    setStatusNotice(null)
    onNotice?.(null)
    if (errors.declineReason && value.trim().length <= MAX_DECLINE_REASON_LENGTH) {
      setErrors((current) => {
        const next = { ...current }
        delete next.declineReason
        return next
      })
    }
  }

  function validateDraft() {
    const nextErrors = {}
    if (status !== 'accepted' && status !== 'declined') {
      nextErrors.status = 'Choose Accept or Decline before saving your response.'
    }
    if (status === 'declined' && declineReason.trim().length > MAX_DECLINE_REASON_LENGTH) {
      nextErrors.declineReason = 'Decline reason must be 1,000 characters or fewer.'
    }
    return nextErrors
  }

  async function reloadLatest() {
    const signal = lifetime.current.signal
    const latest = await reloadEvent(client, authenticatedRequest, bandId, event.eventId, signal)
    if (signal.aborted) throw new Error('Closed')
    if (!latest) return
    const updatedOwn = latest.myInvitationId !== null
      ? latest.slots.find((slot) => slot.invitation?.invitationId === latest.myInvitationId)?.invitation ?? null
      : null
    if (updatedOwn && updatedOwn.invitationId === ownInvitation.invitationId) {
      setLoadedVersion(latest.version)
      setSavedStatus(updatedOwn.status)
      setSavedReason(updatedOwn.declineReason ?? '')
      setStatus(updatedOwn.status === 'pending' ? '' : updatedOwn.status)
      setDeclineReason(updatedOwn.status === 'declined' ? (updatedOwn.declineReason ?? '') : '')
      setErrors({})
      setFormError(null)
      setStatusNotice(null)
    }
  }

  async function submitResponse() {
    const isRetry = mutation.isRetry()
    if (mutation.locked && !isRetry) return
    if (submitting.current) return

    if (!isRetry) {
      const nextErrors = validateDraft()
      setErrors(nextErrors)
      setFormError(null)
      setStatusNotice(null)
      onNotice?.(null)
      if (Object.keys(nextErrors).length > 0) {
        if (nextErrors.status) acceptRef.current?.focus()
        else if (nextErrors.declineReason) reasonRef.current?.focus()
        return
      }
    } else {
      setFormError(null)
    }

    submitting.current = true
    setPending(true)
    const signal = lifetime.current.signal
    const trimmedReason = status === 'declined' ? declineReason.trim() : ''
    const payload = status === 'accepted'
      ? { expectedVersion: loadedVersion, status: 'accepted' }
      : { expectedVersion: loadedVersion, status: 'declined', declineReason: trimmedReason ? trimmedReason : null }

    if (!isRetry) {
      lastSubmissionRef.current = {
        previousStatus: savedStatus,
        previousReason: savedReason,
        submittedStatus: status,
        submittedReason: status === 'declined' ? trimmedReason : '',
      }
    }

    try {
      const savedEvent = await respondToInvitation(
        mutation.request,
        bandId,
        event.eventId,
        ownInvitation.invitationId,
        payload,
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      await cacheUpdatedEvent(client, savedEvent, signal)
      if (signal.aborted) return

      const updatedOwn = savedEvent.myInvitationId !== null
        ? savedEvent.slots.find((slot) => slot.invitation?.invitationId === savedEvent.myInvitationId)?.invitation ?? null
        : null
      const nextStatus = updatedOwn?.status ?? lastSubmissionRef.current?.submittedStatus ?? status
      const nextReason = nextStatus === 'declined' ? (updatedOwn?.declineReason ?? '') : ''

      setLoadedVersion(savedEvent.version)
      setSavedStatus(nextStatus)
      setSavedReason(nextReason)
      setStatus(nextStatus === 'pending' ? '' : nextStatus)
      setDeclineReason(nextStatus === 'declined' ? nextReason : '')
      setErrors({})
      setFormError(null)

      const meta = lastSubmissionRef.current
      const statusLabel = formatInvitationStatus(nextStatus)
      if (meta && meta.previousStatus === meta.submittedStatus) {
        if (meta.submittedStatus === 'declined' && meta.previousReason !== meta.submittedReason) {
          setStatusNotice('Decline reason updated. Your response status is unchanged, so no new notification was queued.')
        } else {
          setStatusNotice(`Your response is already ${statusLabel}. No changes were needed and no new notification was queued.`)
        }
      } else {
        setStatusNotice(`Response saved as ${statusLabel}.`)
      }
      lastSubmissionRef.current = null
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(failure)) return
      if (failure.code === 'BAND_NOT_FOUND') {
        allowNavigation()
        await removeBandAccess(client, bandId, signal)
      } else if (failure.code === 'EVENT_NOT_FOUND' || failure.code === 'NOT_FOUND') {
        allowNavigation()
        await cacheDeletedEvent(client, bandId, event.eventId, signal)
      } else if (failure.code === 'INVITATION_NOT_FOUND') {
        allowNavigation()
        try {
          const refreshed = await reloadEvent(client, authenticatedRequest, bandId, event.eventId, signal)
          if (signal.aborted) return
          if (refreshed) {
            onNotice?.('Your invitation is no longer active. The event has been updated.')
          }
        } catch (reloadFailure) {
          if (signal.aborted || reloadFailure.name === 'AbortError' || reloadFailure.code === 'AUTHENTICATION_REQUIRED') return
          if (reloadFailure.code !== 'BAND_NOT_FOUND') {
            await cacheDeletedEvent(client, bandId, event.eventId, signal)
          }
        }
      } else if (failure.code === 'EVENT_STARTED') {
        allowNavigation()
        onEventStarted?.()
        onNotice?.('This event has already started. Responses are closed.')
        try {
          await reloadEvent(client, authenticatedRequest, bandId, event.eventId, signal)
        } catch {
          // Read-only state is already active from server EVENT_STARTED
        }
      } else if (failure.code === 'VALIDATION_ERROR') {
        const nextErrors = {}
        for (const detail of failure.details ?? []) {
          if (detail.field === 'status' || detail.field === 'declineReason') {
            nextErrors[detail.field] = detail.message
          }
        }
        if (Object.keys(nextErrors).length > 0) {
          setErrors(nextErrors)
          if (nextErrors.status) acceptRef.current?.focus()
          else if (nextErrors.declineReason) reasonRef.current?.focus()
        } else {
          setFormError('Your response could not be saved. Check your selection and try again.')
        }
      } else {
        setFormError('We couldn’t save your response. Try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  function handleSubmit(submitEvent) {
    submitEvent.preventDefault()
    void submitResponse()
  }

  const controlsDisabled = pending || mutation.locked
  const trimmedReasonLength = declineReason.trim().length

  return <section className="event-response" aria-labelledby={headingId}>
    <h2 id={headingId}>Your invitation</h2>
    <p className="event-response-summary">
      Assigned to <strong>{ownSlot.label}</strong> — current status: <strong>{formatInvitationStatus(savedStatus)}</strong>.
    </p>
    {statusNotice && <p className="event-notice" role="status">{statusNotice}</p>}
    {formError && <p className="event-notice" role="alert" tabIndex="-1" ref={errorNoticeRef}>{formError}</p>}
    <MutationRecovery mutation={mutation} pending={pending} onRetry={() => submitResponse()} onReload={reloadLatest} />
    <form className="event-response-form" onSubmit={handleSubmit} noValidate>
      <fieldset className="event-response-choices" aria-describedby={errors.status ? statusErrorId : undefined}>
        <legend>Response</legend>
        <div className="event-response-options">
          <label className="event-response-option">
            <input ref={acceptRef} type="radio" name={`invitation-response-${ownInvitation.invitationId}`}
              value="accepted" checked={status === 'accepted'} disabled={controlsDisabled}
              onChange={() => selectStatus('accepted')} />
            <span>Accept</span>
          </label>
          <label className="event-response-option">
            <input type="radio" name={`invitation-response-${ownInvitation.invitationId}`}
              value="declined" checked={status === 'declined'} disabled={controlsDisabled}
              onChange={() => selectStatus('declined')} />
            <span>Decline</span>
          </label>
        </div>
        {errors.status && <p id={statusErrorId} className="field-error" role="alert">{errors.status}</p>}
      </fieldset>
      {status === 'declined' && <div className="field">
        <label htmlFor={reasonId}>Decline reason (optional)</label>
        <textarea id={reasonId} ref={reasonRef} rows="3" value={declineReason} disabled={controlsDisabled}
          aria-invalid={errors.declineReason ? 'true' : undefined}
          aria-describedby={errors.declineReason ? `${reasonHintId} ${reasonErrorId}` : reasonHintId}
          onChange={(changeEvent) => changeDeclineReason(changeEvent.target.value)} />
        <p id={reasonHintId} className="field-hint">
          Optional, up to 1,000 characters ({trimmedReasonLength}/1,000). Visible only to you and the band leader.
        </p>
        {errors.declineReason && <p id={reasonErrorId} className="field-error" role="alert">{errors.declineReason}</p>}
      </div>}
      <div className="form-actions">
        <button type="submit" disabled={controlsDisabled}>
          {pending ? 'Saving response…' : 'Save response'}
        </button>
      </div>
    </form>
    <UnsavedNavigationDialog blocker={blocker} pending={pending} unresolved={mutation.unresolved} />
  </section>
}

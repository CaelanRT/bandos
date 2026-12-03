import { useEffect, useId, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { memberFullName } from '../bands/api.js'
import { bandKeys, checkBand, checkBands, clearBandResources, removeBandAccess } from '../bands/queries.js'
import { formatEventDate, formatLocalTime } from '../events/schedule.js'
import { cancelPoll, finalizePoll } from './api.js'
import { cacheFinalizedPoll, cacheUpdatedPoll, reloadPoll } from './queries.js'

function formatOptionSummary(option, timezone) {
  return `${formatEventDate(option.date)}, ${formatLocalTime(option.startTime)} – ${formatLocalTime(option.endTime)} (${timezone})`
}

function summarizeOptionVotes(poll, option, invitedUserIds) {
  let yes = 0
  let no = 0
  let unanswered = 0
  const responseByUser = new Map(poll.responses.map((row) => [row.userId, row]))
  for (const userId of invitedUserIds) {
    const row = responseByUser.get(userId)
    const answer = row?.answers.find(
      (entry) => entry.optionId === option.optionId && entry.optionRevision === option.revision,
    )?.answer
    if (answer === 'yes') yes += 1
    else if (answer === 'no') no += 1
    else unanswered += 1
  }
  return { yes, no, unanswered }
}

function formatLineupFailureDetail(detail, slots) {
  const match = /^slots\.(\d+)(?:\.(.+))?$/.exec(detail.field ?? '')
  if (!match) return detail.message
  const index = Number(match[1])
  const slot = slots[index]
  if (!slot) return detail.message
  const who = slot.musician ? `${memberFullName(slot.musician)} (@${slot.musician.username})` : 'Unassigned slot'
  return `${slot.label} (${who}): ${detail.message}`
}

function nextFutureOptionBoundary(options, nowMs) {
  let earliest = null
  for (const option of options) {
    const startMs = Date.parse(option.startsAt)
    if (!Number.isFinite(startMs) || startMs <= nowMs) continue
    if (earliest === null || startMs < earliest) earliest = startMs
  }
  return earliest
}

export function PollTerminalActions({
  bandId,
  poll,
  onNotice,
  allowNavigation,
  onNavigationBlockChange,
  terminalActionsRef,
}) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { authenticatedRequest } = useSession()
  const finalizeMutation = useMutationIntent(authenticatedRequest)
  const cancelMutation = useMutationIntent(authenticatedRequest)

  const headingId = useId()
  const finalizeTitleId = useId()
  const finalizeDescId = useId()
  const cancelTitleId = useId()
  const cancelDescId = useId()

  const [nowMs, setNowMs] = useState(() => Date.now())
  const [finalizeTarget, setFinalizeTarget] = useState(null)
  const [cancelTarget, setCancelTarget] = useState(null)
  const [busy, setBusy] = useState(false)
  const [finalizeError, setFinalizeError] = useState(null)
  const [cancelError, setCancelError] = useState(null)
  const [permissionState, setPermissionState] = useState(null)

  const finalizeDialogRef = useRef(null)
  const finalizeCancelBtnRef = useRef(null)
  const finalizeTriggerRef = useRef(null)
  const cancelDialogRef = useRef(null)
  const cancelKeepBtnRef = useRef(null)
  const cancelTriggerRef = useRef(null)
  const errorAlertRef = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const unresolved = finalizeMutation.unresolved || cancelMutation.unresolved

  useEffect(() => {
    onNavigationBlockChange?.({ busy, unresolved })
  }, [busy, unresolved, onNavigationBlockChange])

  useEffect(() => () => {
    onNavigationBlockChange?.({ busy: false, unresolved: false })
  }, [onNavigationBlockChange])

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const nextBoundary = nextFutureOptionBoundary(poll.options, nowMs)
    if (nextBoundary === null) return undefined
    const delay = Math.min(Math.max(0, nextBoundary - Date.now()), 2147483647)
    const timer = window.setTimeout(() => setNowMs(Date.now()), delay)
    return () => window.clearTimeout(timer)
  }, [poll.options, nowMs])

  useEffect(() => {
    if (!finalizeTarget) return undefined
    const element = finalizeDialogRef.current
    const previous = finalizeTriggerRef.current
    element.showModal()
    finalizeCancelBtnRef.current?.focus()
    return () => {
      element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [finalizeTarget])

  useEffect(() => {
    if (!cancelTarget) return undefined
    const element = cancelDialogRef.current
    const previous = cancelTriggerRef.current
    element.showModal()
    cancelKeepBtnRef.current?.focus()
    return () => {
      element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [cancelTarget])

  useEffect(() => {
    if (finalizeError || cancelError) errorAlertRef.current?.focus()
  }, [finalizeError, cancelError])

  useEffect(() => {
    if (!terminalActionsRef) return undefined
    terminalActionsRef.current = {
      isPending: () => busy,
      isUnresolved: () => unresolved,
    }
    return () => { terminalActionsRef.current = null }
  })

  const invitedSlots = poll.slots.filter((slot) => slot.musician !== null)
  const invitedUserIds = invitedSlots.map((slot) => slot.musician.userId)
  const inviteeCount = invitedUserIds.length
  const hasInvitees = inviteeCount > 0

  const futureOptions = poll.options.filter((option) => Date.parse(option.startsAt) > nowMs)
  const hasFutureOption = futureOptions.length > 0
  const canFinalize = hasInvitees && hasFutureOption

  const editHref = `/bands/${bandId}/polls/${poll.pollId}/edit`
  const membersHref = `/bands/${bandId}/members`

  async function refreshPermission(signal = lifetime.current.signal, activity = false) {
    setPermissionState('checking')
    const results = await Promise.allSettled([
      checkBand(client, authenticatedRequest, bandId, signal, activity),
      checkBands(client, authenticatedRequest, signal, activity),
    ])
    if (signal.aborted) return
    if (!results.every((result) => result.status === 'fulfilled')) {
      setPermissionState('failed')
      return
    }
    setPermissionState(null)
    if (results[0].value?.currentUserRole === 'leader') {
      client.setQueryData(bandKeys.detail(bandId), (current) => current ? { ...current, managementDenied: false } : current)
      setFinalizeError({
        message: 'Your leader access is confirmed. You can try again.',
        lineupErrors: [],
        showRepairLinks: false,
        offerReload: false,
      })
    } else {
      client.setQueryData(bandKeys.detail(bandId), (current) => current ? { ...current, managementDenied: true } : current)
      allowNavigation?.()
      onNotice?.('Only band leaders can finalize or cancel rehearsal polls.')
      try {
        await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
      } catch {
        // Notice is already shown
      }
    }
  }

  async function reloadLatestFromDialog() {
    const signal = lifetime.current.signal
    await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
    if (signal.aborted) throw new Error('Closed')
    setNowMs(Date.now())
    setFinalizeTarget(null)
    setCancelTarget(null)
    setFinalizeError(null)
    setCancelError(null)
  }

  async function reloadLatestFromError() {
    if (busy) return
    const signal = lifetime.current.signal
    setBusy(true)
    try {
      await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
      if (signal.aborted) return
      setNowMs(Date.now())
      setFinalizeError(null)
      setCancelError(null)
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (failure.code !== 'BAND_NOT_FOUND') {
        setFinalizeError({
          message: 'We couldn’t refresh this poll. Try refreshing again.',
          lineupErrors: [],
          showRepairLinks: false,
          offerReload: true,
        })
      }
    } finally {
      if (!signal.aborted) setBusy(false)
    }
  }

  function closeFinalizeDialog() {
    if (submitting.current || busy || finalizeMutation.unresolved) return
    if (finalizeMutation.locked) finalizeMutation.complete()
    setFinalizeTarget(null)
  }

  function closeCancelDialog() {
    if (submitting.current || busy || cancelMutation.unresolved) return
    if (cancelMutation.locked) cancelMutation.complete()
    setCancelTarget(null)
  }

  async function submitFinalize() {
    const isRetry = finalizeMutation.isRetry()
    if (finalizeMutation.locked && !isRetry) return
    if (submitting.current || permissionState || !finalizeTarget) return

    submitting.current = true
    setBusy(true)
    setFinalizeError(null)
    setCancelError(null)
    onNotice?.(null)

    const signal = lifetime.current.signal
    const payload = {
      expectedVersion: finalizeTarget.expectedVersion,
      optionId: finalizeTarget.option.optionId,
      optionRevision: finalizeTarget.option.revision,
    }

    try {
      const { poll: finalizedPoll, event } = await finalizePoll(
        finalizeMutation.request,
        bandId,
        poll.pollId,
        payload,
        signal,
      )
      if (signal.aborted) return
      finalizeMutation.complete()
      if (await cacheFinalizedPoll(client, finalizedPoll, event, signal)) {
        allowNavigation?.()
        navigate(`/bands/${bandId}/events/${event.eventId}`, { state: { pollFinalized: true } })
      }
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (finalizeMutation.handleError(failure)) return
      if (failure.code === 'BAND_NOT_FOUND') {
        allowNavigation?.()
        await removeBandAccess(client, bandId, signal)
      } else if (failure.code === 'POLL_NOT_FOUND' || failure.code === 'EVENT_NOT_FOUND' || failure.code === 'NOT_FOUND') {
        setFinalizeTarget(null)
        try {
          const refreshed = await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
          if (!signal.aborted && refreshed) {
            onNotice?.('This poll was updated. Review its current status below.')
          }
        } catch (reloadFailure) {
          if (signal.aborted || reloadFailure.name === 'AbortError' || reloadFailure.code === 'AUTHENTICATION_REQUIRED') return
          if (reloadFailure.code !== 'BAND_NOT_FOUND') {
            setFinalizeError({
              message: 'We couldn’t load the current poll state. Reload the poll before trying again.',
              lineupErrors: [],
              showRepairLinks: false,
              offerReload: true,
            })
          }
        }
      } else if (failure.code === 'POLL_CLOSED') {
        setFinalizeTarget(null)
        onNotice?.('This poll is already closed. No new rehearsal was created.')
        try {
          await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
        } catch (reloadFailure) {
          if (signal.aborted || reloadFailure.name === 'AbortError' || reloadFailure.code === 'AUTHENTICATION_REQUIRED') return
          if (reloadFailure.code !== 'BAND_NOT_FOUND') {
            setFinalizeError({
              message: 'This poll is already closed, and we couldn’t refresh it automatically. Reload the poll to see its closing state.',
              lineupErrors: [],
              showRepairLinks: false,
              offerReload: true,
            })
          }
        }
      } else if (failure.code === 'LEADER_REQUIRED') {
        setFinalizeTarget(null)
        await clearBandResources(client, bandId, signal)
        if (signal.aborted) return
        client.setQueryData(bandKeys.detail(bandId), (current) => current ? { ...current, managementDenied: true } : current)
        await refreshPermission(signal)
      } else if (failure.code === 'VALIDATION_ERROR') {
        setFinalizeTarget(null)
        const details = Array.isArray(failure.details) ? failure.details : []
        const hasEmptySlots = details.some((detail) => detail.field === 'slots')
        const slotDetails = details.filter((detail) => detail.field === 'slots' || detail.field?.startsWith('slots.'))
        const optionDetails = details.filter((detail) => detail.field === 'optionId' || detail.field === 'optionRevision')
        if (hasEmptySlots) {
          try {
            await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
          } catch {
            // Keep the empty-lineup recovery message below
          }
          if (signal.aborted) return
          setFinalizeError({
            message: 'No rehearsal was created. No musicians are currently invited — add at least one musician in Edit poll or cancel the poll.',
            lineupErrors: slotDetails.map((detail) => formatLineupFailureDetail(detail, poll.slots)),
            showRepairLinks: true,
            offerReload: false,
          })
        } else if (slotDetails.length > 0) {
          setFinalizeError({
            message: 'This poll could not be finalized and remains open. No rehearsal was created. Repair member eligibility or the poll lineup before trying again.',
            lineupErrors: slotDetails.map((detail) => formatLineupFailureDetail(detail, poll.slots)),
            showRepairLinks: true,
            offerReload: false,
          })
        } else if (optionDetails.length > 0) {
          setNowMs(Date.now())
          setFinalizeError({
            message: `This poll could not be finalized and remains open. No rehearsal was created. ${optionDetails.map((detail) => detail.message).join(' ')}`,
            lineupErrors: [],
            showRepairLinks: false,
            offerReload: true,
          })
        } else {
          setFinalizeError({
            message: 'This poll could not be finalized and remains open. No rehearsal was created.',
            lineupErrors: details.map((detail) => detail.message).filter(Boolean),
            showRepairLinks: false,
            offerReload: false,
          })
        }
      } else {
        setFinalizeTarget(null)
        setFinalizeError({
          message: 'We couldn’t finalize this poll. No rehearsal was created. Try again.',
          lineupErrors: [],
          showRepairLinks: false,
          offerReload: false,
        })
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  async function submitCancel() {
    const isRetry = cancelMutation.isRetry()
    if (cancelMutation.locked && !isRetry) return
    if (submitting.current || permissionState || !cancelTarget) return

    submitting.current = true
    setBusy(true)
    setCancelError(null)
    setFinalizeError(null)
    onNotice?.(null)

    const signal = lifetime.current.signal
    try {
      const cancelledPoll = await cancelPoll(
        cancelMutation.request,
        bandId,
        poll.pollId,
        { expectedVersion: cancelTarget.expectedVersion },
        signal,
      )
      if (signal.aborted) return
      cancelMutation.complete()
      setCancelTarget(null)
      await cacheUpdatedPoll(client, cancelledPoll, signal)
      if (signal.aborted) return
      onNotice?.('Rehearsal poll cancelled.')
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (cancelMutation.handleError(failure)) return
      if (failure.code === 'BAND_NOT_FOUND') {
        allowNavigation?.()
        await removeBandAccess(client, bandId, signal)
      } else if (failure.code === 'POLL_NOT_FOUND' || failure.code === 'NOT_FOUND') {
        setCancelTarget(null)
        try {
          await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
        } catch (reloadFailure) {
          if (signal.aborted || reloadFailure.name === 'AbortError' || reloadFailure.code === 'AUTHENTICATION_REQUIRED') return
          if (reloadFailure.code !== 'BAND_NOT_FOUND') {
            setCancelError('We couldn’t load the current poll state. Refresh the poll before trying again.')
          }
        }
      } else if (failure.code === 'POLL_CLOSED') {
        setCancelTarget(null)
        onNotice?.('This poll is already closed.')
        try {
          await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
        } catch (reloadFailure) {
          if (signal.aborted || reloadFailure.name === 'AbortError' || reloadFailure.code === 'AUTHENTICATION_REQUIRED') return
          if (reloadFailure.code !== 'BAND_NOT_FOUND') {
            setCancelError('This poll is already closed, and we couldn’t refresh it automatically. Refresh the poll to see its closing state.')
          }
        }
      } else if (failure.code === 'LEADER_REQUIRED') {
        setCancelTarget(null)
        await clearBandResources(client, bandId, signal)
        if (signal.aborted) return
        client.setQueryData(bandKeys.detail(bandId), (current) => current ? { ...current, managementDenied: true } : current)
        await refreshPermission(signal)
      } else {
        setCancelTarget(null)
        setCancelError('We couldn’t cancel this poll. Try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  return <section className="poll-terminal" aria-labelledby={headingId}>
    <h2 id={headingId}>Finalize or cancel poll</h2>
    <p className="poll-availability-note">
      Choose any future option to schedule one rehearsal for the current invited lineup, or cancel this poll. Poll answers inform your choice and never block finalization.
    </p>

    {permissionState && <div className="event-notice" role="alert">
      <p>{permissionState === 'checking' ? 'Checking your permissions…' : 'We couldn’t confirm leader access.'}</p>
      {permissionState === 'failed' && (
        <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>
      )}
    </div>}

    {finalizeError && <div className="event-notice" role="alert" tabIndex="-1" ref={errorAlertRef}>
      <p>{finalizeError.message}</p>
      {finalizeError.lineupErrors.length > 0 && (
        <ul className="poll-error-list">
          {finalizeError.lineupErrors.map((item, index) => <li key={index}>{item}</li>)}
        </ul>
      )}
      {(finalizeError.showRepairLinks || finalizeError.offerReload) && (
        <div className="poll-repair-links">
          {finalizeError.showRepairLinks && <>
            <Link to={membersHref}>Manage band members</Link>
            <Link to={editHref}>Edit poll lineup</Link>
          </>}
          {finalizeError.offerReload && (
            <button type="button" disabled={busy} onClick={() => { void reloadLatestFromError() }}>
              {busy ? 'Reloading…' : 'Reload latest'}
            </button>
          )}
        </div>
      )}
    </div>}

    {cancelError && <div className="event-notice" role="alert" tabIndex="-1" ref={errorAlertRef}>
      <p>{cancelError}</p>
    </div>}

    {!canFinalize && (
      <div className="event-notice" role="status">
        <p>
          {!hasInvitees && !hasFutureOption
            ? 'Finalization is disabled because no musicians are currently invited and no proposed option is in the future. Elapsed time alone never closes a poll.'
            : !hasInvitees
              ? 'Finalization is disabled because no musicians are currently invited. Add at least one musician in Edit poll, or cancel this poll.'
              : 'Finalization is disabled because no proposed option is in the future. Elapsed time alone never closes a poll — add a future option in Edit poll, or cancel this poll.'}
        </p>
        <div className="poll-repair-links">
          <Link to={editHref}>{!hasInvitees ? 'Add musicians in Edit poll' : 'Add future option in Edit poll'}</Link>
        </div>
      </div>
    )}

    {poll.options.length > 0 && (
      <ul className="poll-option-choices" aria-label="Proposed rehearsal options">
        {poll.options.map((option) => {
          const elapsed = Date.parse(option.startsAt) <= nowMs
          const counts = summarizeOptionVotes(poll, option, invitedUserIds)
          const summaryText = formatOptionSummary(option, poll.timezone)
          const optionDisabled = elapsed || !hasInvitees || busy || Boolean(permissionState)
          return <li key={`${option.optionId}:${option.revision}`} className={`poll-option-choice${optionDisabled ? ' poll-option-choice-disabled' : ''}`}>
            <div className="poll-option-choice-body">
              <span className="poll-option-choice-time">{summaryText}</span>
              <span className="poll-option-choice-votes">
                {counts.yes} Yes, {counts.no} No, {counts.unanswered} Unanswered
                {elapsed && ' · Elapsed'}
              </span>
            </div>
            <button
              type="button"
              disabled={optionDisabled}
              aria-label={`Finalize ${summaryText}`}
              onClick={(event) => {
                if (optionDisabled) return
                finalizeTriggerRef.current = event.currentTarget
                setFinalizeError(null)
                setCancelError(null)
                setFinalizeTarget({
                  expectedVersion: poll.version,
                  option,
                  inviteeCount,
                })
              }}
            >
              Finalize
            </button>
          </li>
        })}
      </ul>
    )}

    <div className="form-actions">
      <button
        ref={cancelTriggerRef}
        className="event-delete-trigger"
        type="button"
        disabled={busy || Boolean(permissionState)}
        onClick={() => {
          setFinalizeError(null)
          setCancelError(null)
          setCancelTarget({
            expectedVersion: poll.version,
            inviteeCount,
          })
        }}
      >
        Cancel poll
      </button>
    </div>

    {finalizeTarget && <dialog
      ref={finalizeDialogRef}
      className="poll-dialog"
      aria-labelledby={finalizeTitleId}
      aria-describedby={finalizeDescId}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={(event) => { event.preventDefault(); closeFinalizeDialog() }}
    >
      <h2 id={finalizeTitleId}>Finalize rehearsal poll?</h2>
      <p id={finalizeDescId}>
        Schedule <strong>{poll.name}</strong> for{' '}
        <strong>{formatOptionSummary(finalizeTarget.option, poll.timezone)}</strong>.
        {' '}Every currently invited musician ({finalizeTarget.inviteeCount}{' '}
        {finalizeTarget.inviteeCount === 1 ? 'musician' : 'musicians'}) will receive a fresh{' '}
        <strong>Pending</strong> rehearsal invitation and must separately accept or decline it; poll answers do not count as event acceptance.
      </p>
      {busy && <p className="event-notice" role="status">Finalizing poll…</p>}
      <MutationRecovery
        mutation={finalizeMutation}
        pending={busy}
        onRetry={() => submitFinalize()}
        onReload={reloadLatestFromDialog}
      />
      <div className="form-actions">
        <button
          ref={finalizeCancelBtnRef}
          type="button"
          disabled={busy || finalizeMutation.unresolved}
          onClick={closeFinalizeDialog}
        >
          Keep open
        </button>
        <button
          type="button"
          disabled={busy || finalizeMutation.locked}
          onClick={() => { void submitFinalize() }}
        >
          {busy ? 'Finalizing…' : 'Confirm finalization'}
        </button>
      </div>
    </dialog>}

    {cancelTarget && <dialog
      ref={cancelDialogRef}
      className="poll-dialog"
      aria-labelledby={cancelTitleId}
      aria-describedby={cancelDescId}
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={(event) => { event.preventDefault(); closeCancelDialog() }}
    >
      <h2 id={cancelTitleId}>Cancel {poll.name}?</h2>
      <p id={cancelDescId}>
        This permanently closes the poll with no rehearsal scheduled. It cannot be reopened.{' '}
        {cancelTarget.inviteeCount > 0
          ? 'Currently invited musicians will be sent a cancellation email according to their notification preferences.'
          : 'No musicians are currently invited, so no cancellation emails will be sent.'}
      </p>
      {busy && <p className="event-notice" role="status">Cancelling poll…</p>}
      <MutationRecovery
        mutation={cancelMutation}
        pending={busy}
        onRetry={() => submitCancel()}
        onReload={reloadLatestFromDialog}
      />
      <div className="form-actions">
        <button
          ref={cancelKeepBtnRef}
          type="button"
          disabled={busy || cancelMutation.unresolved}
          onClick={closeCancelDialog}
        >
          Keep open
        </button>
        <button
          className="event-delete-confirm"
          type="button"
          disabled={busy || cancelMutation.locked}
          onClick={() => { void submitCancel() }}
        >
          {busy ? 'Cancelling…' : 'Confirm cancellation'}
        </button>
      </div>
    </dialog>}
  </section>
}

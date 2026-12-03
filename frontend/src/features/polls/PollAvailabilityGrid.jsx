import { useEffect, useId, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { memberFullName } from '../bands/api.js'
import { removeBandAccess } from '../bands/queries.js'
import { formatEventDate, formatLocalTime } from '../events/schedule.js'
import { saveAvailability } from './api.js'
import { cacheUpdatedPoll, reloadPoll } from './queries.js'

const nameCollator = new Intl.Collator('en', { sensitivity: 'base' })

function buildInvitedRows(poll) {
  const responseByUserId = new Map(poll.responses.map((row) => [row.userId, row]))
  return poll.slots
    .filter((slot) => slot.musician !== null)
    .map((slot) => {
      const response = responseByUserId.get(slot.musician.userId) ?? null
      return {
        slotId: slot.slotId,
        label: slot.label,
        instrumentName: slot.instrumentName,
        musician: slot.musician,
        voteVersion: response?.voteVersion ?? 0,
        answers: response?.answers ?? [],
        needsResponse: response ? response.needsResponse : poll.options.length > 0,
      }
    })
    .sort((left, right) =>
      nameCollator.compare(memberFullName(left.musician), memberFullName(right.musician)) ||
      left.musician.userId - right.musician.userId)
}

function answersMapForRow(options, row) {
  const map = {}
  const answerByOption = new Map(
    (row?.answers ?? []).map((entry) => [`${entry.optionId}:${entry.optionRevision}`, entry.answer]),
  )
  for (const option of options) {
    map[option.optionId] = answerByOption.get(`${option.optionId}:${option.revision}`) ?? ''
  }
  return map
}

function buildSnapshot(poll, userId) {
  const ownRow = userId === null ? null : (poll.responses.find((row) => row.userId === userId) ?? null)
  const savedAnswers = answersMapForRow(poll.options, ownRow)
  return {
    version: poll.version,
    voteVersion: ownRow?.voteVersion ?? 0,
    options: poll.options,
    savedAnswers,
  }
}

function optionSignature(options) {
  return options.map((option) => `${option.optionId}:${option.revision}:${option.date}:${option.startTime}:${option.endTime}`).join('|')
}

function answersSignature(options, answersMap) {
  return options.map((option) => `${option.optionId}:${answersMap[option.optionId] ?? ''}`).join('|')
}

function formatOptionAccessibleLabel(option, timezone) {
  return `${formatEventDate(option.date)}, ${formatLocalTime(option.startTime)} – ${formatLocalTime(option.endTime)} (${timezone})`
}

function formatSavedAnswer(value) {
  if (value === 'yes') return 'Yes'
  if (value === 'no') return 'No'
  return 'Unanswered'
}

function SavedCell({ value }) {
  const statusClass = value === 'yes'
    ? 'poll-cell-status-yes'
    : value === 'no'
      ? 'poll-cell-status-no'
      : 'poll-cell-status-unanswered'
  return <span className={`poll-cell-status ${statusClass}`}>{formatSavedAnswer(value)}</span>
}

export function PollAvailabilityGrid({
  bandId,
  poll,
  canManageOpen,
  onNotice,
  onRefetch,
  gridActionsRef,
  allowNavigation,
  onNavigationBlockChange,
}) {
  const client = useQueryClient()
  const { authenticatedRequest, user } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const headingId = useId()
  const hintId = useId()

  const viewerUserId = user?.userId ?? null
  const [nowMs, setNowMs] = useState(() => Date.now())
  const [snapshot, setSnapshot] = useState(() => buildSnapshot(poll, viewerUserId))
  const [draftAnswers, setDraftAnswers] = useState(() => buildSnapshot(poll, viewerUserId).savedAnswers)
  const [formError, setFormError] = useState(null)
  const [needsOptionReload, setNeedsOptionReload] = useState(false)
  const [statusNotice, setStatusNotice] = useState(null)
  const [pending, setPending] = useState(false)

  const errorNoticeRef = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)
  const lastSubmissionRef = useRef(null)

  const invitedRows = buildInvitedRows(poll)
  const ownInvitedRow = viewerUserId === null
    ? null
    : (invitedRows.find((row) => row.musician.userId === viewerUserId) ?? null)
  const canEditOwnRow = Boolean(poll.state === 'open' && poll.canVote && ownInvitedRow !== null && snapshot.options.length > 0)

  const dirty = canEditOwnRow && snapshot.options.some((option) =>
    (draftAnswers[option.optionId] ?? '') !== (snapshot.savedAnswers[option.optionId] ?? ''))

  useEffect(() => {
    onNavigationBlockChange?.({ dirty, pending, unresolved: mutation.unresolved })
  }, [dirty, pending, mutation.unresolved, onNavigationBlockChange])

  useEffect(() => () => {
    onNavigationBlockChange?.({ dirty: false, pending: false, unresolved: false })
  }, [onNavigationBlockChange])

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (formError) errorNoticeRef.current?.focus()
  }, [formError])

  const incomingSnapshot = buildSnapshot(poll, viewerUserId)
  const snapshotChanged =
    incomingSnapshot.version !== snapshot.version ||
    incomingSnapshot.voteVersion !== snapshot.voteVersion ||
    optionSignature(incomingSnapshot.options) !== optionSignature(snapshot.options) ||
    answersSignature(incomingSnapshot.options, incomingSnapshot.savedAnswers) !== answersSignature(snapshot.options, snapshot.savedAnswers)

  if (!dirty && !pending && !mutation.locked && snapshotChanged) {
    setSnapshot(incomingSnapshot)
    setDraftAnswers(incomingSnapshot.savedAnswers)
    setNeedsOptionReload(false)
  }

  const serverCompositionDrifted = dirty && !mutation.locked && (
    poll.version !== snapshot.version ||
    optionSignature(poll.options) !== optionSignature(snapshot.options)
  )

  const displayOptions = (dirty || pending || mutation.locked) ? snapshot.options : poll.options
  const hasInvitees = invitedRows.length > 0
  const allOptionsElapsed = poll.state === 'open' && displayOptions.length > 0 &&
    displayOptions.every((option) => Date.parse(option.startsAt) <= nowMs)
  const unfilledSlots = poll.slots
    .filter((slot) => slot.musician === null)
    .sort((left, right) => left.position - right.position)

  const unansweredOptions = canEditOwnRow
    ? displayOptions.filter((option) => draftAnswers[option.optionId] !== 'yes' && draftAnswers[option.optionId] !== 'no')
    : []
  const allAnswered = canEditOwnRow && displayOptions.length > 0 && unansweredOptions.length === 0

  function applyPoll(nextPoll) {
    const nextSnapshot = buildSnapshot(nextPoll, viewerUserId)
    setNowMs(Date.now())
    setSnapshot(nextSnapshot)
    setDraftAnswers(nextSnapshot.savedAnswers)
    setFormError(null)
    setNeedsOptionReload(false)
  }

  function selectAnswer(optionId, value) {
    setDraftAnswers((current) => ({ ...current, [optionId]: value }))
    setFormError(null)
    setStatusNotice(null)
    onNotice?.(null)
  }

  async function reloadLatest() {
    const signal = lifetime.current.signal
    const latest = await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
    if (signal.aborted) throw new Error('Closed')
    if (!latest) return
    applyPoll(latest)
    setStatusNotice(null)
  }

  async function submitAvailability() {
    const isRetry = mutation.isRetry()
    if (mutation.locked && !isRetry) return
    if (submitting.current) return
    if (!isRetry && !allAnswered) return

    setFormError(null)
    if (!isRetry) {
      setStatusNotice(null)
      onNotice?.(null)
    }

    submitting.current = true
    setPending(true)
    const signal = lifetime.current.signal
    const payload = {
      expectedVersion: snapshot.version,
      expectedVoteVersion: snapshot.voteVersion,
      answers: snapshot.options.map((option) => ({
        optionId: option.optionId,
        optionRevision: option.revision,
        answer: draftAnswers[option.optionId],
      })),
    }

    if (!isRetry) {
      lastSubmissionRef.current = {
        previousVoteVersion: snapshot.voteVersion,
        previousSignature: answersSignature(snapshot.options, snapshot.savedAnswers),
        submittedSignature: answersSignature(snapshot.options, draftAnswers),
      }
    }

    try {
      const savedPoll = await saveAvailability(mutation.request, bandId, poll.pollId, payload, signal)
      if (signal.aborted) return
      mutation.complete()
      await cacheUpdatedPoll(client, savedPoll, signal)
      if (signal.aborted) return

      applyPoll(savedPoll)
      const meta = lastSubmissionRef.current
      const updatedOwn = viewerUserId === null
        ? null
        : (savedPoll.responses.find((row) => row.userId === viewerUserId) ?? null)
      const unchanged = meta &&
        meta.previousVoteVersion > 0 &&
        meta.previousSignature === meta.submittedSignature &&
        updatedOwn?.voteVersion === meta.previousVoteVersion
      setStatusNotice(unchanged ? 'Availability is already up to date.' : 'Availability saved.')
      lastSubmissionRef.current = null
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(failure)) return
      if (failure.code === 'BAND_NOT_FOUND') {
        allowNavigation()
        await removeBandAccess(client, bandId, signal)
      } else if (failure.code === 'POLL_NOT_FOUND' || failure.code === 'NOT_FOUND') {
        allowNavigation()
        try {
          const refreshed = await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
          if (signal.aborted) return
          if (refreshed) {
            applyPoll(refreshed)
            onNotice?.('You are no longer invited to answer this poll. The poll has been updated.')
          }
        } catch (reloadFailure) {
          if (signal.aborted || reloadFailure.name === 'AbortError' || reloadFailure.code === 'AUTHENTICATION_REQUIRED') return
          if (reloadFailure.code !== 'BAND_NOT_FOUND') {
            setFormError('We couldn’t refresh this poll after your invitation changed. Try refreshing the page.')
          }
        }
      } else if (failure.code === 'POLL_CLOSED') {
        allowNavigation()
        onNotice?.('This poll is closed and no longer accepts availability changes.')
        try {
          const refreshed = await reloadPoll(client, authenticatedRequest, bandId, poll.pollId, signal)
          if (!signal.aborted && refreshed) applyPoll(refreshed)
        } catch {
          // Closed notice is already displayed
        }
      } else if (failure.code === 'VALIDATION_ERROR') {
        const answersError = (failure.details ?? []).find((detail) => detail.field === 'answers')
        if (answersError) {
          setNeedsOptionReload(true)
          setFormError('The poll options changed since you loaded them. Reload latest to answer every current option.')
        } else {
          setFormError('Your availability could not be saved. Check your selections and try again.')
        }
      } else {
        setFormError('We couldn’t save your availability. Try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  function handleSubmit(submitEvent) {
    submitEvent.preventDefault()
    void submitAvailability()
  }

  useEffect(() => {
    if (!gridActionsRef) return undefined
    gridActionsRef.current = {
      isDirty: () => dirty,
      isPending: () => pending,
      isUnresolved: () => mutation.unresolved,
      discardAndRefresh: () => {
        mutation.complete()
        applyPoll(poll)
        setStatusNotice(null)
        onNotice?.(null)
        void onRefetch()
      },
    }
    return () => { gridActionsRef.current = null }
  })

  const controlsDisabled = pending || mutation.locked
  const editHref = `/bands/${bandId}/polls/${poll.pollId}/edit`

  return <section className="poll-availability" aria-labelledby={headingId}>
    <div className="poll-availability-header">
      <h2 id={headingId}>Availability</h2>
      {poll.state !== 'open' && (
        <p className="poll-availability-note">
          This poll is {poll.state}. Saved closing answers are read-only.
        </p>
      )}
      {poll.state === 'open' && !canEditOwnRow && hasInvitees && (
        <p className="poll-availability-note">
          Viewing saved availability read-only. Only currently invited musicians can edit their own row.
        </p>
      )}
    </div>

    {poll.state === 'open' && !hasInvitees && (
      <div className="event-notice" role="status">
        <p>
          {canManageOpen
            ? 'No musicians are currently invited. This poll remains open — add at least one musician in Edit poll, or cancel the poll.'
            : 'No musicians are currently invited. This poll remains open until the band leader updates or cancels it.'}
        </p>
        {canManageOpen && <Link to={editHref}>Edit poll</Link>}
      </div>
    )}

    {allOptionsElapsed && (
      <div className="event-notice" role="status">
        <p>
          {canManageOpen
            ? 'All proposed times have passed. This poll remains open — add future options in Edit poll, or cancel the poll.'
            : 'All proposed times have passed. This poll remains open until the band leader adds future options or cancels it.'}
        </p>
        {canManageOpen && <Link to={editHref}>Edit poll</Link>}
      </div>
    )}

    {statusNotice && <p className="event-notice" role="status">{statusNotice}</p>}

    {serverCompositionDrifted && (
      <div className="event-notice" role="alert">
        <p>This poll changed since you started editing. Your unsaved choices are preserved. Reload latest to see current options (reloading discards unsaved changes).</p>
        <button type="button" disabled={pending} onClick={() => { void reloadLatest() }}>
          Discard changes and reload
        </button>
      </div>
    )}

    {formError && (
      <div className="event-notice" role="alert" tabIndex="-1" ref={errorNoticeRef}>
        <p>{formError}</p>
        {needsOptionReload && (
          <button type="button" disabled={pending} onClick={() => { void reloadLatest() }}>
            Reload latest
          </button>
        )}
      </div>
    )}

    <MutationRecovery mutation={mutation} pending={pending} onRetry={() => submitAvailability()} onReload={reloadLatest} />

    {displayOptions.length === 0 ? (
      <p className="schedule-empty">No proposed times.</p>
    ) : (
      <form className="poll-availability-form" onSubmit={handleSubmit} noValidate>
        <p id={hintId} className="poll-grid-scroll-hint">
          Scroll horizontally inside the table to view all proposed times.
        </p>
        <div className="poll-grid-scroll" role="region" aria-label="Availability table" aria-describedby={hintId} tabIndex={0}>
          <table className="poll-grid-table">
            <thead>
              <tr>
                <th scope="col" className="poll-grid-musician-col">Musician</th>
                {displayOptions.map((option) => {
                  const elapsed = poll.state === 'open' && Date.parse(option.startsAt) <= nowMs
                  return <th key={`${option.optionId}:${option.revision}`} scope="col" className="poll-grid-option-col">
                    <time className="poll-grid-option-date" dateTime={`${option.date}T${option.startTime}`}>
                      {formatEventDate(option.date)}
                    </time>
                    <span className="poll-grid-option-time">
                      {formatLocalTime(option.startTime)} – {formatLocalTime(option.endTime)}
                    </span>
                    <span className="poll-grid-option-timezone">{poll.timezone}</span>
                    {elapsed && <span className="poll-grid-option-elapsed">Elapsed</span>}
                  </th>
                })}
              </tr>
            </thead>
            <tbody>
              {!hasInvitees ? (
                <tr>
                  <td colSpan={displayOptions.length + 1} className="poll-grid-empty">
                    No musicians are currently invited to this poll.
                  </td>
                </tr>
              ) : invitedRows.map((row) => {
                const isOwn = row.musician.userId === viewerUserId
                const isOwnEditable = isOwn && canEditOwnRow
                const musicianName = memberFullName(row.musician)
                const savedMap = answersMapForRow(displayOptions, row)

                return <tr key={row.musician.userId} className={isOwn ? 'poll-grid-own-row' : undefined}>
                  <th scope="row" className="poll-grid-musician-cell">
                    <span className="poll-grid-musician-name">
                      {musicianName}
                      {isOwn && <span className="poll-grid-you"> (You)</span>}
                    </span>
                    <span className="poll-grid-musician-meta">
                      @{row.musician.username} · {row.label}
                    </span>
                  </th>
                  {displayOptions.map((option) => {
                    const optionLabel = formatOptionAccessibleLabel(option, poll.timezone)
                    if (!isOwnEditable) {
                      return <td key={`${option.optionId}:${option.revision}`} className="poll-grid-cell">
                        <SavedCell value={savedMap[option.optionId]} />
                      </td>
                    }
                    const currentValue = draftAnswers[option.optionId] ?? ''
                    const radioName = `poll-${poll.pollId}-option-${option.optionId}`
                    return <td key={`${option.optionId}:${option.revision}`} className="poll-grid-cell poll-grid-cell-editable">
                      <fieldset className="poll-cell-choices">
                        <legend className="sr-only">{musicianName} availability for {optionLabel}</legend>
                        <label className="poll-cell-choice">
                          <input
                            type="radio"
                            name={radioName}
                            value="yes"
                            aria-label={`Yes for ${musicianName} on ${optionLabel}`}
                            checked={currentValue === 'yes'}
                            disabled={controlsDisabled}
                            onChange={() => selectAnswer(option.optionId, 'yes')}
                          />
                          <span aria-hidden="true">Yes</span>
                        </label>
                        <label className="poll-cell-choice">
                          <input
                            type="radio"
                            name={radioName}
                            value="no"
                            aria-label={`No for ${musicianName} on ${optionLabel}`}
                            checked={currentValue === 'no'}
                            disabled={controlsDisabled}
                            onChange={() => selectAnswer(option.optionId, 'no')}
                          />
                          <span aria-hidden="true">No</span>
                        </label>
                      </fieldset>
                      {currentValue === '' && (
                        <span className="poll-cell-status poll-cell-status-unanswered">Unanswered</span>
                      )}
                    </td>
                  })}
                </tr>
              })}
            </tbody>
          </table>
        </div>

        {canEditOwnRow && (
          <div className="poll-availability-actions">
            {!allAnswered && (
              <p className="field-hint">
                Select Yes or No for all {unansweredOptions.length} remaining {unansweredOptions.length === 1 ? 'option' : 'options'} before saving.
              </p>
            )}
            <div className="form-actions">
              <button type="submit" disabled={!allAnswered || controlsDisabled}>
                {pending ? 'Saving availability…' : 'Save availability'}
              </button>
            </div>
          </div>
        )}
      </form>
    )}

    {unfilledSlots.length > 0 && (
      <div className="poll-unfilled-slots">
        <h3>Unfilled lineup slots</h3>
        <ul className="event-lineup-list">
          {unfilledSlots.map((slot) => {
            const showInstrument = slot.instrumentName && slot.instrumentName.toLowerCase() !== slot.label.toLowerCase()
            return <li key={slot.slotId} className="event-lineup-row">
              <div className="event-lineup-slot">
                <span className="event-lineup-label">{slot.label}</span>
                {showInstrument && <span className="event-lineup-instrument">({slot.instrumentName})</span>}
              </div>
              <span className="event-lineup-empty">Empty slot</span>
            </li>
          })}
        </ul>
      </div>
    )}
  </section>
}

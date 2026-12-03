import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { PollAvailabilityGrid } from './PollAvailabilityGrid.jsx'
import { PollTerminalActions } from './PollTerminalActions.jsx'
import { formatPollState, usePoll } from './queries.js'

function PollReadFailure({ query }) {
  if (!query.isError) return null
  return <div className="event-notice" role="alert">
    <p>We couldn’t {query.data ? 'update' : 'load'} this poll.</p>
    <button type="button" disabled={query.isFetching} onClick={() => query.refetch()}>
      {query.isFetching ? 'Retrying…' : 'Retry'}
    </button>
  </div>
}

function DiscardRefreshDialog({ open, onKeep, onDiscard }) {
  const dialogRef = useRef(null)
  const keepRef = useRef(null)

  useEffect(() => {
    if (!open) return undefined
    const previous = document.activeElement
    const element = dialogRef.current
    element.showModal()
    keepRef.current?.focus()
    return () => {
      element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [open])

  if (!open) return null
  return <dialog ref={dialogRef} aria-labelledby="poll-refresh-title" aria-describedby="poll-refresh-description"
    onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
    onCancel={(event) => { event.preventDefault(); onKeep() }}>
    <h2 id="poll-refresh-title">Discard your unsaved availability changes?</h2>
    <p id="poll-refresh-description">Refreshing will load the latest poll answers and discard your unsaved choices.</p>
    <div className="form-actions">
      <button ref={keepRef} type="button" onClick={onKeep}>Keep editing</button>
      <button type="button" onClick={onDiscard}>Discard and refresh</button>
    </div>
  </dialog>
}

export function PollDetail({ bandId, pollId, loadSource, canEdit = false }) {
  const detail = usePoll(bandId, pollId, loadSource)
  const poll = detail.data
  const schedule = `/bands/${bandId}`
  const location = useLocation()
  const navigate = useNavigate()
  const gridActionsRef = useRef(null)
  const terminalActionsRef = useRef(null)
  const [confirmingRefresh, setConfirmingRefresh] = useState(false)
  const [availabilityNotice, setAvailabilityNotice] = useState(null)
  const [gridBlock, setGridBlock] = useState({ dirty: false, pending: false, unresolved: false })
  const [terminalBlock, setTerminalBlock] = useState({ busy: false, unresolved: false })
  const handleGridBlockChange = useCallback((next) => {
    setGridBlock((prev) => prev.dirty === next.dirty && prev.pending === next.pending && prev.unresolved === next.unresolved ? prev : next)
  }, [])
  const handleTerminalBlockChange = useCallback((next) => {
    setTerminalBlock((prev) => prev.busy === next.busy && prev.unresolved === next.unresolved ? prev : next)
  }, [])
  const blockingPending = gridBlock.pending || terminalBlock.busy
  const blockingUnresolved = gridBlock.unresolved || terminalBlock.unresolved
  const { blocker, allowNavigation } = useUnsavedNavigation(gridBlock.dirty || blockingPending || blockingUnresolved)
  const [notice] = useState(() => location.state?.pollCreated
    ? 'Rehearsal poll created and invitations queued.'
    : location.state?.pollSaved
      ? 'Rehearsal poll saved.'
      : location.state?.pollPermissionNotice
        ? 'Only band leaders can edit rehearsal polls.'
        : location.state?.pollClosedNotice
          ? 'This poll is closed and can no longer be edited.'
          : null)

  useEffect(() => {
    if (!location.state?.pollCreated && !location.state?.pollSaved &&
      !location.state?.pollPermissionNotice && !location.state?.pollClosedNotice) return
    const {
      pollCreated: _created,
      pollSaved: _saved,
      pollPermissionNotice: _permission,
      pollClosedNotice: _closed,
      ...state
    } = location.state
    navigate(location.pathname + location.search + location.hash, { replace: true, state })
  }, [location, navigate])

  function handleRefreshClick() {
    if (gridActionsRef.current?.isPending() || terminalActionsRef.current?.isPending()) return
    if (gridActionsRef.current?.isUnresolved() || terminalActionsRef.current?.isUnresolved()) {
      setAvailabilityNotice('Recover your previous request before refreshing.')
      return
    }
    if (gridActionsRef.current?.isDirty()) {
      setConfirmingRefresh(true)
      return
    }
    setAvailabilityNotice(null)
    void detail.refetch()
  }

  function handleConfirmDiscardRefresh() {
    setConfirmingRefresh(false)
    setAvailabilityNotice(null)
    gridActionsRef.current?.discardAndRefresh()
  }

  if (detail.error?.code === 'BAND_NOT_FOUND') return <p className="event-notice" role="status">Checking band access…</p>
  if (poll === null) {
    return <div className="event-recovery">
      <h1>This poll is no longer available.</h1>
      <Link to={schedule}>Back to Schedule</Link>
    </div>
  }

  const canManageOpen = Boolean(poll && canEdit && poll.canManage && poll.state === 'open')

  return <div className="event-detail">
    {notice && <p className="event-notice" role="status">{notice}</p>}
    {availabilityNotice && <p className="event-notice" role="status">{availabilityNotice}</p>}
    {detail.isPending && <p className="event-notice" role="status">Loading poll…</p>}
    <PollReadFailure query={detail} />
    {poll && <article>
      <header className="event-detail-heading">
        <div className="event-detail-title">
          <h1>{poll.name}</h1>
          <div className="poll-detail-actions">
            {canManageOpen && <Link to={`/bands/${bandId}/polls/${pollId}/edit`}>Edit poll</Link>}
            <button type="button" disabled={detail.isFetching} onClick={handleRefreshClick}>
              {detail.isFetching ? 'Refreshing…' : 'Refresh'}
            </button>
          </div>
        </div>
        <p>{formatPollState(poll.state)}</p>
      </header>
      <Link className="event-detail-back" to={schedule}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        Back
      </Link>
      {poll.state === 'finalized' && poll.finalizedEventId !== null && (
        <div className="event-notice">
          <p>
            Finalized rehearsal:{' '}
            <Link to={`/bands/${bandId}/events/${poll.finalizedEventId}`}>View finalized rehearsal</Link>.
            {' '}This poll is permanently closed and cannot be reopened. Make any further schedule or lineup changes through the rehearsal event page.
          </p>
        </div>
      )}
      {poll.state === 'cancelled' && (
        <p className="event-notice">
          This poll was cancelled and is permanently read-only. It cannot be reopened.
        </p>
      )}
      <dl className="event-detail-facts">
        <div><dt>Status</dt><dd>{formatPollState(poll.state)}</dd></div>
        <div><dt>Location</dt><dd>{poll.location}</dd></div>
        <div><dt>Timezone</dt><dd>{poll.timezone}</dd></div>
        <div><dt>Visibility</dt><dd>{poll.hideFromUninvited ? 'Hidden from uninvited band members' : 'Visible to band members'}</dd></div>
      </dl>
      {poll.description !== null && (
        <section className="event-description" aria-labelledby="poll-description-heading">
          <h2 id="poll-description-heading">Description</h2>
          <p>{poll.description}</p>
        </section>
      )}
      <PollAvailabilityGrid
        key={poll.pollId}
        bandId={bandId}
        poll={poll}
        canManageOpen={canManageOpen}
        onNotice={setAvailabilityNotice}
        onRefetch={detail.refetch}
        gridActionsRef={gridActionsRef}
        allowNavigation={allowNavigation}
        onNavigationBlockChange={handleGridBlockChange}
      />
      {canManageOpen && (
        <PollTerminalActions
          key={`terminal-${poll.pollId}`}
          bandId={bandId}
          poll={poll}
          onNotice={setAvailabilityNotice}
          allowNavigation={allowNavigation}
          onNavigationBlockChange={handleTerminalBlockChange}
          terminalActionsRef={terminalActionsRef}
        />
      )}
    </article>}
    <DiscardRefreshDialog
      open={confirmingRefresh}
      onKeep={() => setConfirmingRefresh(false)}
      onDiscard={handleConfirmDiscardRefresh}
    />
    <UnsavedNavigationDialog blocker={blocker} pending={blockingPending} unresolved={blockingUnresolved} />
  </div>
}

import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { memberFullName } from '../bands/api.js'
import { formatEventDate, formatLocalTime } from '../events/schedule.js'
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

export function PollDetail({ bandId, pollId, loadSource, canEdit = false }) {
  const detail = usePoll(bandId, pollId, loadSource)
  const poll = detail.data
  const schedule = `/bands/${bandId}`
  const location = useLocation()
  const navigate = useNavigate()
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

  if (detail.error?.code === 'BAND_NOT_FOUND') return <p className="event-notice" role="status">Checking band access…</p>
  if (poll === null) {
    return <div className="event-recovery">
      <h1>This poll is no longer available.</h1>
      <Link to={schedule}>Back to Schedule</Link>
    </div>
  }

  const canManageOpen = Boolean(poll && canEdit && poll.canManage && poll.state === 'open')
  const sortedSlots = poll ? [...poll.slots].sort((left, right) => left.position - right.position) : []

  return <div className="event-detail">
    {notice && <p className="event-notice" role="status">{notice}</p>}
    {detail.isPending && <p className="event-notice" role="status">Loading poll…</p>}
    <PollReadFailure query={detail} />
    {poll && <article>
      <header className="event-detail-heading">
        <div className="event-detail-title">
          <h1>{poll.name}</h1>
          <div className="poll-detail-actions">
            {canManageOpen && <Link to={`/bands/${bandId}/polls/${pollId}/edit`}>Edit poll</Link>}
            <button type="button" disabled={detail.isFetching} onClick={() => detail.refetch()}>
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
        <p className="event-notice">
          Finalized rehearsal: <Link to={`/bands/${bandId}/events/${poll.finalizedEventId}`}>View finalized rehearsal</Link>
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
      <section className="event-lineup" aria-labelledby="poll-options-heading">
        <h2 id="poll-options-heading">Proposed times</h2>
        {poll.options.length === 0 ? <p className="schedule-empty">No proposed times.</p> : (
          <ul className="event-lineup-list">
            {poll.options.map((option) => (
              <li key={option.optionId} className="event-lineup-row">
                <time dateTime={`${option.date}T${option.startTime}`}>{formatEventDate(option.date)}</time>
                <span>{formatLocalTime(option.startTime)} – {formatLocalTime(option.endTime)} ({poll.timezone})</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      <section className="event-lineup" aria-labelledby="poll-lineup-heading">
        <h2 id="poll-lineup-heading">Lineup</h2>
        <ul className="event-lineup-list">
          {sortedSlots.map((slot) => {
            const showInstrument = slot.instrumentName && slot.instrumentName.toLowerCase() !== slot.label.toLowerCase()
            return <li key={slot.slotId} className="event-lineup-row">
              <div className="event-lineup-slot">
                <span className="event-lineup-label">{slot.label}</span>
                {showInstrument && <span className="event-lineup-instrument">({slot.instrumentName})</span>}
              </div>
              {slot.musician === null ? <span className="event-lineup-empty">Empty slot</span> : (
                <span className="event-lineup-person">
                  {memberFullName(slot.musician)} (@{slot.musician.username})
                </span>
              )}
            </li>
          })}
        </ul>
      </section>
    </article>}
  </div>
}

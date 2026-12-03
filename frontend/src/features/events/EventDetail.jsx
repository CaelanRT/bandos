import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { memberFullName } from '../bands/api.js'
import { formatEventDate, formatLocalTime, isEventEditable, nextStartBoundary } from './schedule.js'
import { formatInvitationStatus } from './lineupForm.js'
import { useEvent } from './queries.js'
import { DeleteEvent } from './DeleteEvent.jsx'
import { InvitationResponseForm } from './InvitationResponseForm.jsx'

function EventReadFailure({ query }) {
  if (!query.isError) return null
  return <div className="event-notice" role="alert">
    <p>We couldn’t {query.data ? 'update' : 'load'} this event.</p>
    <button type="button" disabled={query.isFetching} onClick={() => query.refetch()}>
      {query.isFetching ? 'Retrying…' : 'Retry'}
    </button>
  </div>
}

export function EventDetail({ bandId, eventId, loadSource, canEdit = false }) {
  const detail = useEvent(bandId, eventId, loadSource)
  const event = detail.data
  const [now, setNow] = useState(() => new Date())
  const [serverStartedEventId, setServerStartedEventId] = useState(null)
  const [responseNotice, setResponseNotice] = useState(null)
  useEffect(() => {
    if (!event) return undefined
    const boundary = nextStartBoundary([event])
    if (!boundary) return undefined
    const timer = window.setTimeout(() => setNow(new Date()), Math.min(Math.max(0, boundary.getTime() - Date.now()), 2147483647))
    return () => window.clearTimeout(timer)
  }, [event, now])
  const schedule = `/bands/${bandId}`
  const location = useLocation()
  const navigate = useNavigate()
  const [notice] = useState(() => location.state?.pollFinalized ? 'Rehearsal created from poll and invitations queued.' :
      location.state?.eventCreated ? 'Event created.' :
      location.state?.eventSaved ? 'Event saved.' :
      location.state?.eventPermissionNotice ? 'Only band leaders can edit events.' :
        location.state?.eventManagementPermissionNotice ? 'Only band leaders can manage events.' :
        location.state?.eventEditingClosed ? 'This event has already started and can no longer be edited.' : null)
  useEffect(() => {
    if (!location.state?.pollFinalized && !location.state?.eventCreated && !location.state?.eventSaved && !location.state?.eventPermissionNotice &&
        !location.state?.eventManagementPermissionNotice && !location.state?.eventEditingClosed) return
    const { pollFinalized: _finalized, eventCreated: _created, eventSaved: _saved, eventPermissionNotice: _permission,
      eventManagementPermissionNotice: _managementPermission, eventEditingClosed: _closed, ...state } = location.state
    navigate(location.pathname + location.search + location.hash, { replace: true, state })
  }, [location, navigate])
  if (detail.error?.code === 'BAND_NOT_FOUND') return <p className="event-notice" role="status">Checking band access…</p>
  if (event === null) return <div className="event-recovery"><h1>This event is no longer available.</h1><Link to={schedule}>Back to Schedule</Link></div>
  const serverStarted = serverStartedEventId === event?.eventId
  const beforeStart = Boolean(event && isEventEditable(event) && !serverStarted)
  const canManage = Boolean(event && canEdit && event.canManage)
  const sortedSlots = event ? [...event.slots].sort((left, right) => left.position - right.position) : []
  const ownSlot = event && event.myInvitationId !== null
    ? sortedSlots.find((slot) => slot.invitation?.invitationId === event.myInvitationId) ?? null
    : null
  const ownInvitation = ownSlot?.invitation ?? null
  const canRespond = Boolean(ownInvitation && event.canRespond && beforeStart)
  return <div className="event-detail">
    {notice && <p className="event-notice" role="status">{notice}</p>}
    {responseNotice && <p className="event-notice" role="status">{responseNotice}</p>}
    {detail.isPending && <p className="event-notice" role="status">Loading event…</p>}
    <EventReadFailure query={detail} />
    {event && <article>
      <header className="event-detail-heading">
        <div className="event-detail-title">
          <h1>{event.name}</h1>
          {canManage && <DeleteEvent bandId={bandId} eventId={eventId} event={event} upcoming={beforeStart}
            editHref={beforeStart ? `/bands/${bandId}/events/${eventId}/edit` : null} />}
        </div>
        <p>{event.type === 'rehearsal' ? 'Rehearsal' : 'Performance'}</p>
      </header>
      <Link className="event-detail-back" to={schedule}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="M20 12H4m7-7-7 7 7 7" />
        </svg>
        Back
      </Link>
      <dl className="event-detail-facts">
        <div><dt>Date</dt><dd><time dateTime={event.date}>{formatEventDate(event.date)}</time></dd></div>
        <div><dt>Start time</dt><dd><time dateTime={event.startTime}>{formatLocalTime(event.startTime)}</time></dd></div>
        <div><dt>End time</dt><dd><time dateTime={event.endTime}>{formatLocalTime(event.endTime)}</time></dd></div>
        <div><dt>Timezone</dt><dd>{event.timezone}</dd></div>
        <div><dt>Location</dt><dd>{event.location}</dd></div>
      </dl>
      {event.description !== null && <section className="event-description" aria-labelledby="description-heading"><h2 id="description-heading">Description</h2><p>{event.description}</p></section>}
      <section className="event-lineup" aria-labelledby="lineup-heading">
        <h2 id="lineup-heading">Lineup</h2>
        <ul className="event-lineup-list">
          {sortedSlots.map((slot) => {
            const invitation = slot.invitation
            const showInstrument = slot.instrumentName && slot.instrumentName.toLowerCase() !== slot.label.toLowerCase()
            const canShowDeclineReason = Boolean(
              invitation &&
              Object.hasOwn(invitation, 'declineReason') &&
              typeof invitation.declineReason === 'string' &&
              invitation.declineReason.length > 0 &&
              (event.canManage || invitation.invitationId === event.myInvitationId),
            )
            return <li key={slot.slotId} className="event-lineup-row">
              <div className="event-lineup-slot">
                <span className="event-lineup-label">{slot.label}</span>
                {showInstrument && <span className="event-lineup-instrument">({slot.instrumentName})</span>}
              </div>
              {invitation === null ? <span className="event-lineup-empty">Empty slot</span> : <div className="event-lineup-assignment">
                <span className="event-lineup-person">
                  {memberFullName(invitation)} (@{invitation.username})
                </span>
                <span className={`event-lineup-status event-lineup-status-${invitation.status}`}>
                  {formatInvitationStatus(invitation.status)}
                </span>
                {canShowDeclineReason && <p className="event-lineup-reason">
                  <strong>Decline reason:</strong> {invitation.declineReason}
                </p>}
              </div>}
            </li>
          })}
        </ul>
      </section>
      {ownInvitation && (canRespond ? <InvitationResponseForm
        key={ownInvitation.invitationId}
        bandId={bandId}
        event={event}
        ownSlot={ownSlot}
        ownInvitation={ownInvitation}
        onEventStarted={() => setServerStartedEventId(event.eventId)}
        onNotice={setResponseNotice}
      /> : <section className="event-response" aria-labelledby="response-heading">
        <h2 id="response-heading">Your invitation</h2>
        <p className="event-response-closed">
          Your response is <strong>{formatInvitationStatus(ownInvitation.status)}</strong>. This event has started and responses are closed.
        </p>
      </section>)}
    </article>}
  </div>
}

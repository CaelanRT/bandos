import { useEffect, useState } from 'react'
import { focusManager } from '@tanstack/react-query'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { formatLocalTime, groupEvents, nextBrowserCalendarBoundary, nextStartBoundary } from './schedule.js'
import { useEvents } from './queries.js'
import { formatPollState, usePolls } from '../polls/queries.js'

function ScheduleReadFailure({ query, subject = 'this schedule' }) {
  if (!query.isError) return null
  return <div role="alert">
    <p>We couldn’t {query.data ? 'update' : 'load'} {subject}.</p>
    <button type="button" disabled={query.isFetching} onClick={() => query.refetch()}>
      {query.isFetching ? 'Retrying…' : 'Retry'}
    </button>
  </div>
}

function EventRow({ bandId, event }) {
  return <li>
    <Link className="schedule-event" to={`/bands/${bandId}/events/${event.eventId}`}>
      <time dateTime={`${event.date}T${event.startTime}`}>{formatLocalTime(event.startTime)}</time>
      <strong>{event.name}</strong>
      <span className="schedule-event-type">{event.type === 'rehearsal' ? 'Rehearsal' : 'Performance'}</span>
      <span className="schedule-event-location">{event.location}</span>
    </Link>
  </li>
}

function EventSection({ title, groups, bandId }) {
  const classification = title.toLowerCase()
  return <section className="schedule-section" aria-labelledby={`${classification}-events-heading`}>
    <h3 id={`${classification}-events-heading`}>{title}</h3>
    {groups.length === 0 ? <p className="schedule-empty">No {classification} events.</p> : groups.map((group, index) => <section className="schedule-group" key={`${group.date}-${index}`} aria-labelledby={`${classification}-events-${group.date}-${index}`}>
      <h4 id={`${classification}-events-${group.date}-${index}`}>{group.label}</h4>
      <ul aria-label={`${group.label} ${title.toLowerCase()} events`}>
        {group.events.map((event) => <EventRow key={event.eventId} bandId={bandId} event={event} />)}
      </ul>
    </section>)}
  </section>
}

function PollGroup({ title, polls, bandId }) {
  const classification = title.toLowerCase()
  return <section className="schedule-poll-group" aria-labelledby={`${classification}-polls-heading`}>
    <h3 id={`${classification}-polls-heading`}>{title}</h3>
    {polls.length === 0 ? <p className="schedule-empty">No {classification} rehearsal polls.</p> : (
      <ul className="schedule-poll-list" aria-label={`${title} rehearsal polls`}>
        {polls.map((poll) => (
          <li key={poll.pollId} className="schedule-poll-item">
            <Link className="schedule-poll" to={`/bands/${bandId}/polls/${poll.pollId}`}>
              <strong>{poll.name}</strong>
              <span className="schedule-poll-state">{formatPollState(poll.state)}</span>
            </Link>
            {poll.state === 'finalized' && poll.finalizedEventId !== null && (
              <Link className="schedule-poll-event" to={`/bands/${bandId}/events/${poll.finalizedEventId}`}>
                View finalized rehearsal
              </Link>
            )}
          </li>
        ))}
      </ul>
    )}
  </section>
}

export function BandSchedule({ bandId, loadSource, canCreate = false }) {
  const events = useEvents(bandId, loadSource)
  const polls = usePolls(bandId, loadSource)
  const location = useLocation()
  const navigate = useNavigate()
  const [deletedNotice, setDeletedNotice] = useState(() => location.state?.eventDeleted === true)
  const [now, setNow] = useState(() => new Date())
  const groups = events.data ? groupEvents(events.data, now) : null
  const openPolls = polls.data ? polls.data.filter((poll) => poll.state === 'open') : null
  const closedPolls = polls.data ? polls.data.filter((poll) => poll.state !== 'open') : null

  useEffect(() => focusManager.subscribe(() => {
    if (focusManager.isFocused()) setNow(new Date())
  }), [])

  useEffect(() => {
    if (!location.state?.eventDeleted) return
    const { eventDeleted: _deleted, ...state } = location.state
    navigate(location.pathname + location.search + location.hash, { replace: true, state })
  }, [location, navigate])

  useEffect(() => {
    if (!events.data) return undefined
    const startBoundary = nextStartBoundary(events.data, now)
    const calendarBoundary = nextBrowserCalendarBoundary(now)
    const boundary = !startBoundary || calendarBoundary < startBoundary ? calendarBoundary : startBoundary
    const timer = window.setTimeout(() => setNow(new Date()), Math.min(Math.max(0, boundary.getTime() - Date.now()), 2147483647))
    return () => window.clearTimeout(timer)
  }, [events.data, now])

  return <div className="band-schedule">
    <div className="schedule-heading"><h2>Schedule</h2>
      {canCreate && <Link to={`/bands/${bandId}/events/new`}>Create event</Link>}</div>
    {deletedNotice && <p className="schedule-notice" role="status">Event deleted. <button type="button" onClick={() => setDeletedNotice(false)}>Dismiss</button></p>}
    {events.isPending && <p className="schedule-message" role="status">Loading schedule…</p>}
    <div className="schedule-notice"><ScheduleReadFailure query={events} /></div>
    {groups && <>
      <EventSection title="Upcoming" groups={groups.upcoming} bandId={bandId} />
      <EventSection title="Past" groups={groups.past} bandId={bandId} />
    </>}
    <section className="schedule-section schedule-polls" aria-labelledby="rehearsal-polls-heading">
      <div className="schedule-heading">
        <h2 id="rehearsal-polls-heading">Rehearsal polls</h2>
        {canCreate && <Link to={`/bands/${bandId}/polls/new`}>Create poll</Link>}
      </div>
      {polls.isPending && <p className="schedule-message" role="status">Loading rehearsal polls…</p>}
      <div className="schedule-notice"><ScheduleReadFailure query={polls} subject="rehearsal polls" /></div>
      {polls.data && <>
        <PollGroup title="Open" polls={openPolls} bandId={bandId} />
        <PollGroup title="Closed" polls={closedPolls} bandId={bandId} />
      </>}
    </section>
  </div>
}

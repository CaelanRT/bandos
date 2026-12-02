import { Link, Navigate } from 'react-router-dom'
import { usePoll } from './queries.js'

export function EditPoll({ band, pollId, loadSource }) {
  const detail = usePoll(band.bandId, pollId, loadSource)
  const poll = detail.data
  const schedule = `/bands/${band.bandId}`
  const pollPath = `/bands/${band.bandId}/polls/${pollId}`

  if (detail.error?.code === 'BAND_NOT_FOUND') return <p className="event-notice" role="status">Checking band access…</p>
  if (poll === null) {
    return <div className="event-recovery">
      <h1>This poll is no longer available.</h1>
      <Link to={schedule}>Back to Schedule</Link>
    </div>
  }
  if (poll && !poll.canManage) {
    return <Navigate to={pollPath} replace state={{ pollPermissionNotice: true }} />
  }
  if (poll && poll.state !== 'open') {
    return <Navigate to={pollPath} replace state={{ pollClosedNotice: true }} />
  }

  return <section className="event-form" aria-labelledby="edit-poll-heading">
    <h2 id="edit-poll-heading">Edit rehearsal poll</h2>
    {detail.isPending && <p className="event-notice" role="status">Loading poll…</p>}
    {detail.isError && <div className="event-notice" role="alert">
      <p>We couldn’t {detail.data ? 'update' : 'load'} this poll.</p>
      <button type="button" disabled={detail.isFetching} onClick={() => detail.refetch()}>
        {detail.isFetching ? 'Retrying…' : 'Retry'}
      </button>
    </div>}
    {poll && <>
      <p>Editing <strong>{poll.name}</strong>.</p>
      <p><Link to={pollPath}>Back to poll</Link></p>
    </>}
  </section>
}

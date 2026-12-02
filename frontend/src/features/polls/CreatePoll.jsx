import { Link } from 'react-router-dom'

export function CreatePoll({ band }) {
  return <section className="event-form" aria-labelledby="create-poll-heading">
    <h2 id="create-poll-heading">Create rehearsal poll</h2>
    <p>Create a rehearsal poll for {band.name} to collect musician availability before scheduling a rehearsal.</p>
    <p><Link to={`/bands/${band.bandId}`}>Back to Schedule</Link></p>
  </section>
}

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useLocation, useNavigate, useParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { AccountMenu } from '../../app/AccountMenu.jsx'
import { useSession } from '../../app/sessionContext.js'
import { memberFullName, parseBandId, sortBands, sortMembers } from './api.js'
import { BandSettings } from './BandSettings.jsx'
import { AddBandMember } from './AddBandMember.jsx'
import { MemberEligibilityEditor } from './MemberEligibilityEditor.jsx'
import { RemoveBandMember } from './RemoveBandMember.jsx'
import { destinationFromLocation } from '../../app/destination.js'
import { bandKeys, checkBand, checkBands, useBand, useBands } from './queries.js'
import { parseEventId } from '../events/api.js'
import { EventDetail } from '../events/EventDetail.jsx'
import { BandSchedule } from '../events/BandSchedule.jsx'
import { CreateEvent } from '../events/CreateEvent.jsx'
import { EditEvent } from '../events/EditEvent.jsx'
import { parsePollId } from '../polls/api.js'
import { PollDetail } from '../polls/PollDetail.jsx'
import { CreatePoll } from '../polls/CreatePoll.jsx'
import { EditPoll } from '../polls/EditPoll.jsx'
import { Datebook } from '../datebook/Datebook.jsx'

export function BandLinks({ bands }) {
  return <ul>{sortBands(bands).map((band) => (
    <li key={band.bandId}><NavLink to={`/bands/${band.bandId}`}>{band.name}</NavLink></li>
  ))}</ul>
}

function ReadFailure({ query, subject }) {
  if (!query.isError) return null
  return <div role="alert">
    <p>We couldn’t {query.data ? 'update' : 'load'} {subject}.</p>
    <button type="button" disabled={query.isFetching} onClick={() => query.refetch()}>
      {query.isFetching ? 'Retrying…' : 'Retry'}
    </button>
  </div>
}

export function BandShell({ children, bands, context }) {
  const location = useLocation()
  const [narrow, setNarrow] = useState(() => window.matchMedia?.('(max-width: 47.999rem)').matches ?? false)
  const [openAt, setOpenAt] = useState(null)
  if (openAt !== null && openAt !== location.key) setOpenAt(null)
  const open = narrow && openAt === location.key
  const dismissDrawer = useCallback(() => setOpenAt(null), [])
  const menu = useRef(null)
  const drawer = useRef(null)
  const returnFocusAt = useRef(null)
  const index = useRef(null)
  const main = useRef(null)
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 48rem)')
    if (!media) return
    function resize() {
      setNarrow(!media.matches)
      if (media.matches) setOpenAt(null)
    }
    resize()
    media.addEventListener('change', resize)
    return () => media.removeEventListener('change', resize)
  }, [])
  useLayoutEffect(() => {
    main.current?.focus({ preventScroll: true })
  }, [location.key])
  useLayoutEffect(() => {
    if (!open) {
      if (returnFocusAt.current === location.key) menu.current?.focus()
      returnFocusAt.current = null
      return
    }
    const previousOverflow = document.documentElement.style.overflow
    document.documentElement.style.overflow = 'hidden'
    index.current?.querySelector('a')?.focus()
    return () => { document.documentElement.style.overflow = previousOverflow }
  }, [open, location.key])
  function closeMenu() {
    returnFocusAt.current = location.key
    setOpenAt(null)
  }
  function containFocus(event) {
    if (event.key === 'Escape') { event.preventDefault(); closeMenu() }
    if (event.key !== 'Tab') return
    const controls = [...drawer.current.querySelectorAll('a[href], button')].filter((control) => !control.disabled)
    const first = controls[0]
    const last = controls.at(-1)
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault(); last?.focus()
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault(); first?.focus()
    }
  }
  const navigation = <nav ref={index} id="band-index" className="band-index" aria-label="Primary"
    onClick={(event) => {
      if (open && event.target.closest('a[href]') && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) closeMenu()
    }}>
    <NavLink to="/" end>Datebook</NavLink>
    <h2>Your bands</h2>
    {bands.isPending && <p role="status">Loading bands…</p>}
    <ReadFailure query={bands} subject="your bands" />
    {bands.data && <BandLinks bands={bands.data} />}
    <CreateBandLink compact />
  </nav>
  return <div className="band-shell">
    <a className="skip-link" href="#main-content" inert={open}>Skip to main content</a>
    <header className="workspace-header" inert={open}>
      <button ref={menu} className="menu-toggle" type="button" aria-label="Open navigation"
        aria-expanded={open} aria-controls="navigation-drawer" onClick={() => setOpenAt(location.key)}>
        <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
          <path d="M3 6h18M3 12h18M3 18h18" />
        </svg>
      </button>
      <Link className="workspace-wordmark" to="/">Bandos</Link>
      <p>{context}</p>
      <AccountMenu drawerOpen={open} onOpen={dismissDrawer} />
    </header>
    {narrow ? <div className="navigation-overlay" hidden={!open} onClick={(event) => {
      if (event.target === event.currentTarget) closeMenu()
    }}>
      <div ref={drawer} id="navigation-drawer" className="navigation-drawer" role="dialog"
        aria-modal="true" aria-label="Navigation" onKeyDown={containFocus}>
        <div className="drawer-header">
          <span className="drawer-wordmark">BandOS</span>
          <button type="button" aria-label="Close navigation" onClick={closeMenu}>
            <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75">
              <path d="m6 6 12 12M18 6 6 18" />
            </svg>
          </button>
        </div>
        {navigation}
      </div>
    </div> : navigation}
    <main ref={main} id="main-content" tabIndex="-1" inert={open}>{children}</main>
  </div>
}

export function BandsHome() {
  const bands = useBands()
  const { user } = useSession()
  return <BandShell bands={bands} context="Datebook">
    <div className="datebook-home">
      <DeletionNotice />
      <h1>Personal datebook</h1>
      <Datebook />
      {bands.data?.length === 0 && <div className="datebook-empty">
        <p>You don’t belong to any bands yet.</p>
        <CreateBandLink />
        <p>Already playing with a band? Share your username, @{user.username}, with its leader so they can add you.</p>
      </div>}
    </div>
  </BandShell>
}

const instrumentCollator = new Intl.Collator('en', { sensitivity: 'base' })

function memberInstrumentNames(member, instrumentMap) {
  return [...new Set(member.instrumentIds)]
    .map((id) => instrumentMap.get(id))
    .filter(Boolean)
    .sort((a, b) => instrumentCollator.compare(a, b))
}

function BandMembers({ band }) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const { members } = band
  const leader = band.currentUserRole === 'leader' && !band.managementDenied
  const [previousLeader, setPreviousLeader] = useState(leader)
  const [editingUserId, setEditingUserId] = useState(null)
  const [removingUserId, setRemovingUserId] = useState(null)
  const [rosterNotice, setRosterNotice] = useState(null)
  const [rosterError, setRosterError] = useState(null)
  const [permission, setPermission] = useState(null)
  const returnFocusUserId = useRef(null)
  const returnRemoveFocusUserId = useRef(null)
  const focusHeading = useRef(false)
  const membersHeading = useRef(null)
  const editButtons = useRef(new Map())
  const removeButtons = useRef(new Map())
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  if (previousLeader !== leader) setPreviousLeader(leader)
  if (previousLeader && !leader) {
    if (editingUserId !== null) setEditingUserId(null)
    if (removingUserId !== null) setRemovingUserId(null)
  }
  if (editingUserId !== null && !members.some((member) => member.userId === editingUserId)) {
    setEditingUserId(null)
  }
  if (removingUserId !== null && !members.some((member) => member.userId === removingUserId)) {
    setRemovingUserId(null)
  }

  useEffect(() => {
    if (returnFocusUserId.current === null || editingUserId !== null) return
    editButtons.current.get(returnFocusUserId.current)?.focus()
    returnFocusUserId.current = null
  }, [editingUserId])

  useEffect(() => {
    if (removingUserId !== null) return
    if (focusHeading.current) {
      membersHeading.current?.focus()
      focusHeading.current = false
      returnRemoveFocusUserId.current = null
      return
    }
    if (returnRemoveFocusUserId.current === null) return
    removeButtons.current.get(returnRemoveFocusUserId.current)?.focus()
    returnRemoveFocusUserId.current = null
  }, [removingUserId])

  async function refreshPermission(signal = lifetime.current.signal, activity = false) {
    setPermission('checking')
    const results = await Promise.allSettled([
      checkBand(client, authenticatedRequest, band.bandId, signal, activity),
      checkBands(client, authenticatedRequest, signal, activity),
    ])
    if (signal.aborted) return
    if (results.every((result) => result.status === 'fulfilled')) {
      client.setQueryData(bandKeys.detail(band.bandId), (latest) => latest ? { ...latest, managementDenied: false } : latest)
      setPermission(null)
    } else {
      setPermission('failed')
    }
  }

  async function handleEditDenied(signal) {
    setEditingUserId(null)
    setRosterError(null)
    setRosterNotice('Your permissions changed. Only leaders can edit member instruments.')
    await refreshPermission(signal)
  }

  async function handleRemoveDenied() {
    setRemovingUserId(null)
    setRosterError(null)
    setRosterNotice('Your permissions changed. Only leaders can remove members.')
    await refreshPermission()
  }

  const permitted = leader && !permission
  const removingMember = permitted && removingUserId !== null
    ? members.find((member) => member.userId === removingUserId && member.role !== 'leader') ?? null
    : null
  const actionBusy = editingUserId !== null || removingUserId !== null
  const instrumentMap = new Map((band.instruments ?? []).map((item) => [item.instrumentId, item.name]))
  return <section className="band-people" aria-labelledby="members-heading">
    <h2 ref={membersHeading} id="members-heading" tabIndex="-1">Members</h2>
    <p className="member-eligibility-note">
      Eligible instruments control who can be assigned to future events, rehearsal polls, and default lineups. Existing issued event assignments remain unchanged.
    </p>
    {rosterNotice && <p className="member-add-notice" role="status">{rosterNotice}</p>}
    {rosterError && <p className="member-remove-error" role="alert">{rosterError}</p>}
    {permission === 'checking' && <p role="status">Checking your permissions…</p>}
    {permission === 'failed' && <div role="alert">
      <p>We couldn’t check your permissions.</p>
      <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>
    </div>}
    {!permission && <AddBandMember band={band} suppressPermissionNotice={Boolean(rosterNotice)} />}
    {members.length === 0 ? <p>No active members to display.</p> :
      <ul aria-label="Band members" className="member-list">
        {sortMembers(members).map((member) => {
          const names = memberInstrumentNames(member, instrumentMap)
          const editing = permitted && editingUserId === member.userId
          const fullName = memberFullName(member)
          const isOwner = member.role === 'leader'
          return <li key={member.userId}>
            <p className="member-name"><strong>{fullName}</strong></p>
            <p className="member-username">@{member.username}</p>
            <p className="member-role">{isOwner ? 'Leader' : 'Member'}</p>
            <p className="member-instruments">
              {names.length > 0 ? names.join(', ') : 'No eligible instruments'}
            </p>
            {permitted && (
              <div className="member-actions">
                <button
                  ref={(node) => {
                    if (node) editButtons.current.set(member.userId, node)
                    else editButtons.current.delete(member.userId)
                  }}
                  type="button"
                  disabled={actionBusy}
                  aria-expanded={editing}
                  aria-label={`Edit instruments for ${fullName}`}
                  onClick={() => {
                    setRosterNotice(null)
                    setRosterError(null)
                    setEditingUserId(member.userId)
                  }}
                >
                  Edit instruments
                </button>
                {!isOwner ? (
                  <button
                    ref={(node) => {
                      if (node) removeButtons.current.set(member.userId, node)
                      else removeButtons.current.delete(member.userId)
                    }}
                    type="button"
                    className="band-delete-trigger"
                    disabled={actionBusy}
                    aria-label={`Remove ${fullName}`}
                    onClick={() => {
                      setRosterNotice(null)
                      setRosterError(null)
                      setRemovingUserId(member.userId)
                    }}
                  >
                    Remove member
                  </button>
                ) : (
                  <p className="member-owner-note">
                    To leave this band, transfer ownership or delete the band in <Link to={`/bands/${band.bandId}/settings`}>band settings</Link>.
                  </p>
                )}
              </div>
            )}
            {editing && (
              <MemberEligibilityEditor
                key={member.userId}
                band={band}
                member={member}
                onSaved={({ member: savedMember }) => {
                  returnFocusUserId.current = savedMember.userId
                  setEditingUserId(null)
                  setRosterNotice(`Updated eligible instruments for ${memberFullName(savedMember)}.`)
                }}
                onCancel={(options) => {
                  returnFocusUserId.current = member.userId
                  setEditingUserId(null)
                  if (options?.message) setRosterNotice(options.message)
                }}
                onDenied={handleEditDenied}
              />
            )}
          </li>
        })}
      </ul>}
    {removingMember && (
      <RemoveBandMember
        key={removingMember.userId}
        band={band}
        member={removingMember}
        onRemoved={(removedMember) => {
          focusHeading.current = true
          setRemovingUserId(null)
          setRosterError(null)
          setRosterNotice(`Removed ${memberFullName(removedMember)} from ${band.name}.`)
        }}
        onCancel={(options) => {
          returnRemoveFocusUserId.current = removingMember.userId
          setRemovingUserId(null)
          if (options?.message) setRosterNotice(options.message)
          if (options?.error) setRosterError(options.error)
        }}
        onDenied={handleRemoveDenied}
      />
    )}
  </section>
}

export function BandWorkspace({ section = 'Schedule' }) {
  const { bandId: parameter } = useParams()
  const bandId = parseBandId(parameter)
  const { eventId: eventParameter } = useParams()
  const eventId = parseEventId(eventParameter)
  const { pollId: pollParameter } = useParams()
  const pollId = parsePollId(pollParameter)
  const bands = useBands()
  const detail = useBand(bandId)
  const band = detail.data
  const location = useLocation()
  return <BandShell bands={bands} context={band ? `${band.name} · ${section}` : 'Band workspace'}>
    {bandId === null ? <div className="workspace-message"><h1>Invalid band address</h1><Link to="/">Go home</Link></div> :
      band === null ? <div className="workspace-message"><h1>This band is no longer available</h1><Link to="/">Go home</Link></div> : <>
        {detail.isPending && <p className="workspace-message" role="status">Loading band…</p>}
        <div className="workspace-notice"><ReadFailure query={detail} subject="this band" /></div>
        {band && <>
          {section === 'Settings' && band.currentUserRole === 'member' &&
            <Navigate to={`/bands/${band.bandId}`} replace state={{ bandPermissionNotice: true }} />}
          {section === 'Create event' && band.currentUserRole === 'member' &&
            <Navigate to={`/bands/${band.bandId}`} replace state={{ eventPermissionNotice: true }} />}
          {section === 'Edit event' && band.currentUserRole === 'member' && eventId !== null &&
            <Navigate to={`/bands/${band.bandId}/events/${eventId}`} replace state={{ eventPermissionNotice: true }} />}
          {section === 'Create poll' && band.currentUserRole === 'member' &&
            <Navigate to={`/bands/${band.bandId}`} replace state={{ pollPermissionNotice: true }} />}
          {section === 'Edit poll' && band.currentUserRole === 'member' && pollId !== null &&
            <Navigate to={`/bands/${band.bandId}/polls/${pollId}`} replace state={{ pollPermissionNotice: true }} />}
          <div className="workspace-notice">
            {section === 'Schedule' && location.state?.bandPermissionNotice &&
              <p role="status">Only band leaders can access Settings.</p>}
            {section === 'Schedule' && location.state?.eventPermissionNotice &&
              <p role="status">Only band leaders can create events.</p>}
            {section === 'Schedule' && location.state?.eventManagementPermissionNotice &&
              <p role="status">Only band leaders can manage events.</p>}
            {section === 'Schedule' && location.state?.pollPermissionNotice &&
              <p role="status">Only band leaders can create rehearsal polls.</p>}
            {section === 'Schedule' && location.state?.ownershipTransferredTo &&
              <p role="status">Ownership transferred to {location.state.ownershipTransferredTo}. You remain a member of this band.</p>}
          </div>
          {section !== 'Event' && section !== 'Poll' && <div className="workspace-identity"><h1>{band.name}</h1>
            <p>{band.currentUserRole === 'leader' ? 'Leader' : 'Member'}</p></div>}
          <nav className="workspace-navigation" aria-label="Band workspace">
            <NavLink to={`/bands/${band.bandId}`} end>Schedule</NavLink>
            <NavLink to={`/bands/${band.bandId}/members`}
              onClick={(event) => { if (section === 'Members') event.preventDefault() }}>Members</NavLink>
            {band.currentUserRole === 'leader' && !band.managementDenied &&
              <NavLink to={`/bands/${band.bandId}/settings`}
                onClick={(event) => { if (section === 'Settings') event.preventDefault() }}>Settings</NavLink>}
          </nav>
          {section === 'Event' ? eventId === null ? <div className="event-recovery">
            <h1>This event is no longer available.</h1><Link to={'/bands/' + band.bandId}>Back to Schedule</Link>
          </div> : <EventDetail loadSource={detail.loadSource} bandId={band.bandId} eventId={eventId} canEdit={band.currentUserRole === 'leader' && !band.managementDenied} /> :
            section === 'Settings' ? band.currentUserRole === 'leader' && <BandSettings key={band.bandId} band={band} /> :
            section === 'Members' ? <BandMembers key={band.bandId} band={band} /> :
            section === 'Create event' ? band.currentUserRole === 'leader' && <CreateEvent key={band.bandId} band={band} /> :
            section === 'Edit event' ? eventId === null ? <div className="event-recovery"><h1>This event is no longer available.</h1><Link to={'/bands/' + band.bandId}>Back to Schedule</Link></div> :
              band.currentUserRole === 'leader' && <EditEvent loadSource={detail.loadSource} key={`${band.bandId}-${eventId}`} band={band} eventId={eventId} /> :
            section === 'Poll' ? pollId === null ? <div className="event-recovery">
              <h1>This poll is no longer available.</h1><Link to={'/bands/' + band.bandId}>Back to Schedule</Link>
            </div> : <PollDetail loadSource={detail.loadSource} bandId={band.bandId} pollId={pollId} canEdit={band.currentUserRole === 'leader' && !band.managementDenied} /> :
            section === 'Create poll' ? band.currentUserRole === 'leader' && <CreatePoll key={band.bandId} band={band} /> :
            section === 'Edit poll' ? pollId === null ? <div className="event-recovery"><h1>This poll is no longer available.</h1><Link to={'/bands/' + band.bandId}>Back to Schedule</Link></div> :
              band.currentUserRole === 'leader' && <EditPoll loadSource={detail.loadSource} key={`${band.bandId}-${pollId}`} band={band} pollId={pollId} /> :
              <BandSchedule loadSource={detail.loadSource} key={band.bandId} bandId={band.bandId} canCreate={band.currentUserRole === 'leader' && !band.managementDenied} />}
        </>}
      </>}
  </BandShell>
}

function CreateBandLink({ compact = false }) {
  const location = useLocation()
  const current = /^\/bands\/new\/?$/.test(location.pathname)
  return <Link to="/bands/new"
    className={compact ? 'create-band-action' : undefined}
    aria-label={compact ? 'Create a band' : undefined}
    aria-current={current ? 'page' : undefined}
    state={current ? location.state : { creationOrigin: destinationFromLocation(location) }}
    onClick={(event) => { if (current) event.preventDefault() }}>
    {compact ? <>
      <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
        <path d="M12 5v14M5 12h14" />
      </svg>
      <span className="create-band-label">Create a band</span>
    </> : 'Create a band'}
  </Link>
}

function DeletionNotice() {
  const location = useLocation()
  const navigate = useNavigate()
  const [deleted] = useState(() => location.state?.bandDeleted === true)
  useEffect(() => {
    if (!location.state?.bandDeleted) return
    const { bandDeleted: _consumed, ...state } = location.state
    navigate(location.pathname + location.search + location.hash, { replace: true, state })
  }, [location, navigate])
  return deleted ? <p role="status">Band deleted.</p> : null
}

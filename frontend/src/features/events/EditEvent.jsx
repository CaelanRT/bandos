import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../../app/sessionContext.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { bandKeys, checkBand, checkBands, clearBandResources, removeBandAccess } from '../bands/queries.js'
import { updateEvent } from './api.js'
import { cacheDeletedEvent, cacheUpdatedEvent, reloadEvent, useEvent } from './queries.js'
import {
  changedEventValues,
  classifyScheduleEdit,
  eventFieldNames,
  eventTimezoneOptions,
  eventValues,
  timezoneLabel,
  validateEventValues,
} from './eventForm.js'
import {
  createEventLineupSlots,
  isLineupDirty,
  mapSlotValidationDetails,
  normalizeLineupSlots,
  summarizeLineupChanges,
  validateLineupSlots,
} from './lineupForm.js'
import { LineupEditor } from './LineupEditor.jsx'
import { isEventEditable, nextStartBoundary } from './schedule.js'

const timezoneOptions = eventTimezoneOptions()

const scheduleImpactMessages = {
  reconfirm: 'Changing date, start/end time, or shifting the scheduled instants will reset Accepted invitations to Pending so musicians can confirm again. Declined invitations stay Declined, and updates are sent on save.',
  timezone_alias: 'This timezone alias keeps the same local time and scheduled instants. Existing responses will be retained, and an event update will be sent on save.',
  detail_only: 'Non-time detail edits retain existing invitation responses and send an event update to retained Pending and Accepted invitees on save.',
}

export function EditEvent({ band, eventId, loadSource }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const detail = useEvent(band.bandId, eventId, loadSource)
  const event = detail.data
  const [now, setNow] = useState(() => new Date())
  const [version, setVersion] = useState(null)
  const [bandVersion, setBandVersion] = useState(band.version)
  const [loadedEvent, setLoadedEvent] = useState(null)
  const [values, setValues] = useState(null)
  const [original, setOriginal] = useState(null)
  const [hideFromUninvited, setHideFromUninvited] = useState(false)
  const [originalHideFromUninvited, setOriginalHideFromUninvited] = useState(false)
  const [baselineSlots, setBaselineSlots] = useState([])
  const [slots, setSlots] = useState([])
  const [touched, setTouched] = useState({})
  const [errors, setErrors] = useState({})
  const [slotErrors, setSlotErrors] = useState({})
  const [lineupError, setLineupError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [retryAt, setRetryAt] = useState(null)
  const [reloadCount, setReloadCount] = useState(0)
  const [focusRequest, setFocusRequest] = useState(0)
  const [pending, setPending] = useState(false)
  const [customUnresolvedKeys, setCustomUnresolvedKeys] = useState([])
  const [permissionChecking, setPermissionChecking] = useState(false)
  const [permissionFailed, setPermissionFailed] = useState(() => Boolean(band.managementDenied))
  const fields = useRef({})
  const slotRefs = useRef(new Map())
  const focusTargetRef = useRef(null)
  const notice = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const changedDetails = values !== null && original !== null ? changedEventValues(values, original) : {}
  const visibilityChanged = values !== null && hideFromUninvited !== originalHideFromUninvited
  const slotsChanged = values !== null && isLineupDirty(slots, baselineSlots)
  const dirty = values !== null && original !== null && (
    Object.keys(changedDetails).length > 0 || visibilityChanged || slotsChanged
  )
  const unresolved = mutation.unresolved || customUnresolvedKeys.length > 0
  const { blocker, allowNavigation } = useUnsavedNavigation(dirty || unresolved)

  if (band.version > bandVersion) {
    setBandVersion(band.version)
  }

  if (event && event.canManage !== false && values === null && !permissionChecking && !permissionFailed) {
    const initial = eventValues(event)
    const initialSlots = createEventLineupSlots(event.slots)
    setLoadedEvent(event)
    setValues(initial)
    setOriginal(initial)
    setVersion(event.version)
    setHideFromUninvited(event.hideFromUninvited)
    setOriginalHideFromUninvited(event.hideFromUninvited)
    setBaselineSlots(initialSlots)
    setSlots(initialSlots.map((slot) => ({ ...slot })))
  }

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => { if (formError) notice.current?.focus() }, [formError])
  useEffect(() => {
    if (!focusRequest || pending) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (!target) return
    if (target.type === 'field') fields.current[target.field]?.focus()
    else if (target.type === 'slot') slotRefs.current.get(`${target.key}:${target.part}`)?.focus()
  }, [focusRequest, pending])
  useEffect(() => {
    if (!event) return undefined
    const boundary = nextStartBoundary([event], now)
    if (!boundary) return undefined
    const delay = Math.min(Math.max(0, boundary.getTime() - Date.now()), 2147483647)
    const timer = window.setTimeout(() => setNow(new Date()), delay)
    return () => window.clearTimeout(timer)
  }, [event, now])
  useEffect(() => {
    if (event === null) {
      allowNavigation()
      navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true })
    } else if (event && event.canManage === false) {
      allowNavigation()
      navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true, state: { eventPermissionNotice: true } })
    } else if (event && !isEventEditable(event, now)) {
      allowNavigation()
      navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true, state: { eventEditingClosed: true } })
    }
  }, [allowNavigation, band.bandId, event, eventId, navigate, now])

  function clearDraft() {
    setLoadedEvent(null)
    setValues(null)
    setOriginal(null)
    setVersion(null)
    setHideFromUninvited(false)
    setOriginalHideFromUninvited(false)
    setBaselineSlots([])
    setSlots([])
    setErrors({})
    setTouched({})
    setSlotErrors({})
    setLineupError(null)
    setFormError(null)
    setRetryAt(null)
  }

  function validate(nextValues, changed) {
    const next = validateEventValues(nextValues)
    setErrors(Object.fromEntries(Object.entries(next).filter(([field]) => touched[field] || changed === null || field === changed)))
    return next
  }
  function change(field, value) {
    const next = { ...values, [field]: value }
    setValues(next); setFormError(null)
    if (touched[field]) validate(next, field)
  }
  function blur(field) {
    setTouched((current) => ({ ...current, [field]: true }))
    const next = validateEventValues(values)
    setErrors((current) => ({ ...current, ...(next[field] ? { [field]: next[field] } : { [field]: undefined }) }))
  }
  function clearSlotError(slotKey, part) {
    setLineupError(null)
    setFormError(null)
    setSlotErrors((current) => {
      if (slotKey === null && part) {
        let changed = false
        const next = {}
        for (const [key, value] of Object.entries(current)) {
          if (value[part]) {
            changed = true
            const { [part]: _removed, ...rest } = value
            if (Object.keys(rest).length > 0) next[key] = rest
          } else {
            next[key] = value
          }
        }
        return changed ? next : current
      }
      if (!current[slotKey]) return current
      if (!part) {
        const { [slotKey]: _removed, ...rest } = current
        return rest
      }
      if (!current[slotKey][part]) return current
      const { [part]: _removed, ...restSlot } = current[slotKey]
      if (Object.keys(restSlot).length === 0) {
        const { [slotKey]: _deleted, ...rest } = current
        return rest
      }
      return { ...current, [slotKey]: restSlot }
    })
  }
  function handleCustomInstrumentSaved({ band: savedBand }) {
    setBandVersion(savedBand.version)
    setFormError(null)
    setLineupError(null)
  }
  function handleCustomUnresolvedChange(slotKey, isUnresolved) {
    setCustomUnresolvedKeys((current) => {
      const exists = current.includes(slotKey)
      if (isUnresolved && !exists) return [...current, slotKey]
      if (!isUnresolved && exists) return current.filter((key) => key !== slotKey)
      return current
    })
  }
  async function refreshPermission(signal = lifetime.current.signal, activity = false) {
    setPermissionChecking(true); setPermissionFailed(false)
    const results = await Promise.allSettled([
      checkBand(client, authenticatedRequest, band.bandId, signal, activity),
      checkBands(client, authenticatedRequest, signal, activity),
    ])
    if (signal.aborted) return
    setPermissionChecking(false)
    if (!results.every((result) => result.status === 'fulfilled')) { setPermissionFailed(true); return }
    if (results[0].value?.currentUserRole === 'leader') {
      client.setQueryData(bandKeys.detail(band.bandId), (current) => current ? { ...current, managementDenied: false } : current)
      return
    }
    allowNavigation()
    navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true, state: { eventPermissionNotice: true } })
  }
  async function handleLeaderDenied(signal) {
    clearDraft()
    await clearBandResources(client, band.bandId, signal)
    if (signal.aborted) return
    client.setQueryData(bandKeys.detail(band.bandId), (latest) => latest ? { ...latest, managementDenied: true } : latest)
    await refreshPermission(signal)
  }
  async function reloadBandLatest() {
    const latestBand = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (latestBand) setBandVersion(latestBand.version)
  }
  async function reloadLatest() {
    const signal = lifetime.current.signal
    const latest = await reloadEvent(client, authenticatedRequest, band.bandId, eventId, signal)
    if (signal.aborted) throw new Error('Closed')
    const latestBand = await checkBand(client, authenticatedRequest, band.bandId, signal, true).catch(() => null)
    if (signal.aborted) throw new Error('Closed')
    if (latestBand) setBandVersion(latestBand.version)
    if (latest) {
      const initial = eventValues(latest)
      const initialSlots = createEventLineupSlots(latest.slots)
      setLoadedEvent(latest)
      setValues(initial)
      setOriginal(initial)
      setVersion(latest.version)
      setHideFromUninvited(latest.hideFromUninvited)
      setOriginalHideFromUninvited(latest.hideFromUninvited)
      setBaselineSlots(initialSlots)
      setSlots(initialSlots.map((slot) => ({ ...slot })))
      setErrors({}); setTouched({})
      setSlotErrors({}); setLineupError(null); setFormError(null); setRetryAt(null)
      setReloadCount((value) => value + 1)
    }
  }

  async function submit(formEvent) {
    formEvent.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || permissionChecking || permissionFailed || (!dirty && !mutation.isRetry())) return
    if (retryAt && Date.now() < retryAt) { notice.current?.focus(); return }
    const nextErrors = mutation.isRetry() ? {} : validateEventValues(values)
    const lineupValidation = (mutation.isRetry() || !slotsChanged)
      ? { lineupError: null, slotErrors: {}, firstInvalid: null }
      : validateLineupSlots(slots, band.instruments, band.members)
    setTouched(Object.fromEntries(eventFieldNames.map((field) => [field, true])))
    setErrors(nextErrors)
    setSlotErrors(lineupValidation.slotErrors)
    setLineupError(lineupValidation.lineupError)
    setFormError(null)
    const invalid = eventFieldNames.find((field) => nextErrors[field])
    if (invalid) { fields.current[invalid]?.focus(); return }
    if (lineupValidation.firstInvalid) {
      slotRefs.current.get(`${lineupValidation.firstInvalid.key}:${lineupValidation.firstInvalid.part}`)?.focus()
      return
    }
    if (lineupValidation.lineupError) return

    submitting.current = true; setPending(true)
    const signal = lifetime.current.signal
    const body = {
      expectedVersion: version,
      ...changedDetails,
      ...(visibilityChanged ? { hideFromUninvited } : {}),
      ...(slotsChanged ? { slots: normalizeLineupSlots(slots) } : {}),
    }
    try {
      const updated = await updateEvent(mutation.request, band.bandId, eventId, body, signal)
      if (signal.aborted) return
      mutation.complete()
      if (await cacheUpdatedEvent(client, updated, signal)) {
        allowNavigation()
        navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true, state: { eventSaved: true } })
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        clearDraft()
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'EVENT_STARTED') {
        clearDraft()
        await reloadEvent(client, authenticatedRequest, band.bandId, eventId, signal).catch(() => undefined)
        if (signal.aborted) return
        allowNavigation()
        navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true, state: { eventEditingClosed: true } })
      } else if (error.code === 'EVENT_NOT_FOUND' || error.code === 'NOT_FOUND') {
        clearDraft()
        await cacheDeletedEvent(client, band.bandId, eventId, signal)
        if (signal.aborted) return
        allowNavigation()
        navigate(`/bands/${band.bandId}/events/${eventId}`, { replace: true })
      } else if (error.code === 'LEADER_REQUIRED') {
        await handleLeaderDenied(signal)
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const mapped = Object.fromEntries(details.filter((item) => eventFieldNames.includes(item.field)).map((item) => [item.field, item.message]))
        const mappedSlots = mapSlotValidationDetails(details, slots)
        setErrors((current) => ({ ...current, ...mapped }))
        setSlotErrors(mappedSlots.slotErrors)
        setLineupError(mappedSlots.lineupError)
        const remaining = [
          ...details
            .filter((item) => !eventFieldNames.includes(item.field) && item.field !== 'slots' && !item.field?.startsWith('slots.'))
            .map((item) => item.message),
          ...mappedSlots.unmappedMessages,
        ]
        setFormError(remaining.join(' ') || (details.length ? null : 'Check the event details and lineup and try again.'))
        const firstField = eventFieldNames.find((field) => mapped[field])
        if (firstField) {
          focusTargetRef.current = { type: 'field', field: firstField }
          setFocusRequest((value) => value + 1)
        } else if (mappedSlots.firstInvalid) {
          focusTargetRef.current = { type: 'slot', key: mappedSlots.firstInvalid.key, part: mappedSlots.firstInvalid.part }
          setFocusRequest((value) => value + 1)
        }
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        setFormError('We couldn’t save this event. Your changes are still here and no updates were sent.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  if (detail.error?.code === 'BAND_NOT_FOUND') return <p className="event-notice" role="status">Checking band access…</p>
  if (permissionChecking || permissionFailed) {
    return <section className="event-editor" aria-labelledby="edit-event-heading">
      <h2 id="edit-event-heading">Edit event</h2>
      <div className="event-notice" role="alert">
        <p>{permissionChecking ? 'Checking your permissions…' : 'We couldn’t confirm leader access. Check your permissions to continue.'}</p>
        {permissionFailed && <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>}
      </div>
    </section>
  }
  if (detail.isError && values === null) return <div className="event-notice" role="alert">
    <p>We couldn’t load this event.</p>
    <button type="button" disabled={detail.isFetching} onClick={() => detail.refetch()}>
      {detail.isFetching ? 'Retrying…' : 'Retry'}
    </button>
  </div>
  if (detail.isPending || values === null) return <p className="event-notice" role="status">Loading event…</p>

  const locked = pending || permissionChecking || permissionFailed
  const scheduleImpact = classifyScheduleEdit(values, original, loadedEvent)
  const lineupChanges = slotsChanged ? summarizeLineupChanges(slots, baselineSlots, band.members, band.instruments) : []
  const fieldProps = (field) => ({
    ref: (element) => { fields.current[field] = element }, name: field, value: values[field], disabled: locked || mutation.locked,
    'aria-invalid': Boolean(errors[field]), 'aria-describedby': errors[field] ? `${field}-error` : undefined,
    onChange: (input) => change(field, input.target.value), onBlur: () => blur(field),
  })

  return <section className="event-editor" aria-labelledby="edit-event-heading">
    <h2 id="edit-event-heading">Edit event</h2>
    <form className="band-form event-form" onSubmit={submit} noValidate>
      {formError && <p className="event-notice" ref={notice} role="alert" tabIndex="-1">{formError}</p>}
      <MutationRecovery mutation={mutation} pending={pending} onRetry={() => submit({ preventDefault() {} })} onReload={reloadLatest} />
      <label htmlFor="event-name">Name</label><input id="event-name" {...fieldProps('name')} />{errors.name && <p id="name-error">{errors.name}</p>}
      <label htmlFor="event-type">Type</label><select id="event-type" {...fieldProps('type')}><option value="">Choose a type</option><option value="rehearsal">Rehearsal</option><option value="performance">Performance</option></select>{errors.type && <p id="type-error">{errors.type}</p>}
      <label htmlFor="event-date">Date</label><input id="event-date" type="date" {...fieldProps('date')} />{errors.date && <p id="date-error">{errors.date}</p>}
      <label htmlFor="event-start-time">Start time</label><input id="event-start-time" type="time" step="60" {...fieldProps('startTime')} />{errors.startTime && <p id="startTime-error">{errors.startTime}</p>}
      <label htmlFor="event-end-time">End time</label><input id="event-end-time" type="time" step="60" {...fieldProps('endTime')} />{errors.endTime && <p id="endTime-error">{errors.endTime}</p>}
      <label htmlFor="event-timezone">Timezone</label><input id="event-timezone" list="event-timezones" autoComplete="off" {...fieldProps('timezone')} />
      <datalist id="event-timezones">{timezoneOptions.map((timezone) => <option key={timezone} value={timezone} label={timezoneLabel(timezone)} />)}</datalist>
      <p className="event-field-hint" id="event-timezone-hint">Search for a timezone and select its IANA name.</p>{errors.timezone && <p id="timezone-error">{errors.timezone}</p>}
      <p className="field-hint event-schedule-hint">
        Changing date, start/end time, or a timezone that shifts scheduled instants resets Accepted invitations to Pending (Declined stays Declined) and sends updates on save. Representation-only timezone aliases and non-time edits retain existing responses.
      </p>
      <label htmlFor="event-location">Location</label><input id="event-location" {...fieldProps('location')} />{errors.location && <p id="location-error">{errors.location}</p>}
      <label htmlFor="event-description">Description (optional)</label><textarea id="event-description" {...fieldProps('description')} />{errors.description && <p id="description-error">{errors.description}</p>}

      <div className="event-visibility-field">
        <label className="checkbox-field" htmlFor="event-hide-from-uninvited">
          <input
            id="event-hide-from-uninvited"
            type="checkbox"
            checked={hideFromUninvited}
            disabled={locked || mutation.locked}
            aria-describedby="event-hide-from-uninvited-hint"
            onChange={(input) => {
              setHideFromUninvited(input.target.checked)
              setFormError(null)
            }}
          />
          <span>Hide from uninvited band members</span>
        </label>
        <p id="event-hide-from-uninvited-hint" className="field-hint">
          Only band leaders and invited musicians (including those who decline) can see a hidden event. This setting does not send invitations or add anyone to a datebook.
        </p>
      </div>

      <LineupEditor
        key={reloadCount}
        band={band}
        bandVersion={bandVersion}
        slots={slots}
        onSlotsChange={setSlots}
        slotErrors={slotErrors}
        onClearSlotError={clearSlotError}
        lineupError={lineupError}
        disabled={locked || mutation.locked}
        showIssuedDetails
        onCustomInstrumentSaved={handleCustomInstrumentSaved}
        onCustomUnresolvedChange={handleCustomUnresolvedChange}
        onDenied={handleLeaderDenied}
        onReloadLatest={reloadBandLatest}
        slotRefs={slotRefs}
        description="Edit this event’s lineup privately without changing the band’s instrumentation. Existing issued invitations stay unchanged until you save."
      />

      {dirty && (
        <section className="event-change-review" aria-label="Pending changes">
          <h3>Pending changes</h3>
          {scheduleImpactMessages[scheduleImpact] && <p>{scheduleImpactMessages[scheduleImpact]}</p>}
          {visibilityChanged && (
            <p>
              {hideFromUninvited
                ? 'Visibility: will hide this event from uninvited band members on save.'
                : 'Visibility: will make this event visible to all band members on save.'}
            </p>
          )}
          {lineupChanges.length > 0 && (
            <ul>
              {lineupChanges.map((item, index) => <li key={index}>{item}</li>)}
            </ul>
          )}
          <p className="field-hint">All changes stay private until you save.</p>
        </section>
      )}

      <p className="field-hint event-submit-hint">
        Invitations, removals, and event updates are sent when you save changes.
      </p>
      <div className="form-actions">
        <button type="submit" disabled={mutation.locked || locked || !dirty}>{pending ? 'Saving changes…' : 'Save changes'}</button>
        <button type="button" disabled={locked} onClick={() => navigate(`/bands/${band.bandId}/events/${eventId}`)}>Cancel</button>
      </div>
      {pending && <p className="event-notice" role="status">Saving changes…</p>}
    </form>
    <UnsavedNavigationDialog unresolved={unresolved} blocker={blocker} pending={pending} />
  </section>
}

import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../../app/sessionContext.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { bandKeys, checkBand, checkBands, clearBandResources, removeBandAccess } from '../bands/queries.js'
import { createEvent } from './api.js'
import { cacheCreatedEvent } from './queries.js'
import { detectBrowserTimezone, emptyEventValues, eventFieldNames, normalizeEventValues, validateEventValues } from './eventForm.js'
import {
  createTemplateLineupSlots,
  isLineupDirty,
  mapSlotValidationDetails,
  normalizeLineupSlots,
  validateLineupSlots,
} from './lineupForm.js'
import { LineupEditor } from './LineupEditor.jsx'

const visibleFieldNames = eventFieldNames.filter((field) => field !== 'timezone')
const detectionError = 'We couldn’t detect a supported browser timezone. Your details are still here. Retry timezone detection before creating the event.'

export function CreateEvent({ band }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const [version, setVersion] = useState(band.version)
  const [values, setValues] = useState(() => ({ ...emptyEventValues, timezone: detectBrowserTimezone() }))
  const [hideFromUninvited, setHideFromUninvited] = useState(false)
  const [baselineSlots, setBaselineSlots] = useState(() => createTemplateLineupSlots(band.instrumentation))
  const [slots, setSlots] = useState(() => baselineSlots.map((slot) => ({ ...slot })))
  const [timezoneError, setTimezoneError] = useState(() => values.timezone ? null : detectionError)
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
  const timezoneNotice = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const dirty =
    JSON.stringify(normalizeEventValues({ ...values, timezone: '' })) !== JSON.stringify(normalizeEventValues(emptyEventValues)) ||
    hideFromUninvited !== false ||
    isLineupDirty(slots, baselineSlots)
  const unresolved = mutation.unresolved || customUnresolvedKeys.length > 0
  const { blocker, allowNavigation } = useUnsavedNavigation(dirty || unresolved)

  // Keep an untouched create form aligned with fresh authoritative band template/version.
  if (!dirty && !mutation.locked && customUnresolvedKeys.length === 0 && band.version !== version) {
    const nextSlots = createTemplateLineupSlots(band.instrumentation)
    setVersion(band.version)
    setBaselineSlots(nextSlots)
    setSlots(nextSlots.map((slot) => ({ ...slot })))
  }

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])
  useEffect(() => { if (formError) notice.current?.focus() }, [formError])
  useEffect(() => { if (timezoneError) timezoneNotice.current?.focus() }, [timezoneError])
  useEffect(() => {
    if (!focusRequest || pending) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (!target) return
    if (target.type === 'field') fields.current[target.field]?.focus()
    else if (target.type === 'slot') slotRefs.current.get(`${target.key}:${target.part}`)?.focus()
  }, [focusRequest, pending])

  function retryTimezone() {
    const timezone = detectBrowserTimezone()
    setValues((current) => ({ ...current, timezone }))
    setTimezoneError(timezone ? null : detectionError)
    if (timezone) fields.current.date?.focus()
    else timezoneNotice.current?.focus()
  }

  function validate(nextValues, changed) {
    const next = validateEventValues(nextValues)
    setErrors(() => Object.fromEntries(Object.entries(next).filter(([field]) => touched[field] || changed === null || field === changed)))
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
    setVersion(savedBand.version)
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
    if (!results.every((result) => result.status === 'fulfilled')) {
      setPermissionFailed(true)
      return
    }
    const latest = results[0].value
    if (latest?.currentUserRole === 'leader') {
      client.setQueryData(bandKeys.detail(band.bandId), (current) => current ? { ...current, managementDenied: false } : current)
      return
    }
    allowNavigation()
    navigate(`/bands/${band.bandId}`, { replace: true, state: { eventPermissionNotice: true } })
  }
  async function handleLeaderDenied(signal) {
    await clearBandResources(client, band.bandId, signal)
    if (signal.aborted) return
    client.setQueryData(bandKeys.detail(band.bandId), (latest) => latest ? { ...latest, managementDenied: true } : latest)
    await refreshPermission(signal)
  }
  async function reloadLatest() {
    const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (latest) {
      const timezone = detectBrowserTimezone()
      const nextSlots = createTemplateLineupSlots(latest.instrumentation)
      setVersion(latest.version)
      setValues({ ...emptyEventValues, timezone })
      setHideFromUninvited(false)
      setBaselineSlots(nextSlots)
      setSlots(nextSlots.map((slot) => ({ ...slot })))
      setTimezoneError(timezone ? null : detectionError)
      setErrors({}); setTouched({})
      setSlotErrors({}); setLineupError(null); setFormError(null); setRetryAt(null)
      setReloadCount((value) => value + 1)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || permissionChecking || permissionFailed) return
    if (retryAt && Date.now() < retryAt) { notice.current?.focus(); return }
    if (timezoneError && !mutation.isRetry()) { timezoneNotice.current?.focus(); return }
    const nextErrors = mutation.isRetry() ? {} : validateEventValues(values)
    const lineupValidation = mutation.isRetry()
      ? { lineupError: null, slotErrors: {}, firstInvalid: null }
      : validateLineupSlots(slots, band.instruments, band.members)
    setTouched(Object.fromEntries(eventFieldNames.map((field) => [field, true])))
    setErrors(nextErrors)
    setSlotErrors(lineupValidation.slotErrors)
    setLineupError(lineupValidation.lineupError)
    setFormError(null)
    if (nextErrors.timezone) {
      setTimezoneError(detectionError)
      timezoneNotice.current?.focus()
      return
    }
    const invalid = visibleFieldNames.find((field) => nextErrors[field])
    if (invalid) { fields.current[invalid]?.focus(); return }
    if (lineupValidation.firstInvalid) {
      slotRefs.current.get(`${lineupValidation.firstInvalid.key}:${lineupValidation.firstInvalid.part}`)?.focus()
      return
    }
    if (lineupValidation.lineupError) {
      return
    }
    submitting.current = true; setPending(true)
    const signal = lifetime.current.signal
    try {
      const created = await createEvent(
        mutation.request,
        band.bandId,
        {
          ...normalizeEventValues(values),
          templateVersion: version,
          hideFromUninvited,
          slots: normalizeLineupSlots(slots),
        },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      if (await cacheCreatedEvent(client, created, signal)) {
        allowNavigation()
        navigate(`/bands/${band.bandId}/events/${created.eventId}`, { replace: true, state: { eventCreated: true } })
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        await handleLeaderDenied(signal)
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const mapped = Object.fromEntries(details.filter((detail) => visibleFieldNames.includes(detail.field)).map((detail) => [detail.field, detail.message]))
        const rejectedTimezone = details.filter((detail) => detail.field === 'timezone').map((detail) => detail.message).join(' ')
        const mappedSlots = mapSlotValidationDetails(details, slots)
        if (rejectedTimezone) setTimezoneError(`${rejectedTimezone} Retry timezone detection before creating the event.`)
        setErrors((current) => ({ ...current, ...mapped }))
        setSlotErrors(mappedSlots.slotErrors)
        setLineupError(mappedSlots.lineupError)
        const remaining = [
          ...details
            .filter((detail) => !eventFieldNames.includes(detail.field) && detail.field !== 'slots' && !detail.field?.startsWith('slots.'))
            .map((detail) => detail.message),
          ...mappedSlots.unmappedMessages,
        ]
        setFormError(remaining.join(' ') || (details.length ? null : 'Check the event details and lineup and try again.'))
        if (!rejectedTimezone) {
          const firstField = visibleFieldNames.find((field) => mapped[field])
          if (firstField) {
            focusTargetRef.current = { type: 'field', field: firstField }
            setFocusRequest((value) => value + 1)
          } else if (mappedSlots.firstInvalid) {
            focusTargetRef.current = { type: 'slot', key: mappedSlots.firstInvalid.key, part: mappedSlots.firstInvalid.part }
            setFocusRequest((value) => value + 1)
          }
        }
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        setFormError('We couldn’t save this event or send invitations. Your details are still here.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }
  const locked = pending || permissionChecking || permissionFailed
  const fieldProps = (field) => ({
    ref: (element) => { fields.current[field] = element }, name: field, value: values[field], disabled: locked || mutation.locked,
    'aria-invalid': Boolean(errors[field]), 'aria-describedby': errors[field] ? `${field}-error` : undefined,
    onChange: (event) => change(field, event.target.value), onBlur: () => blur(field),
  })
  return <section className="event-editor" aria-labelledby="create-event-heading">
    <h2 id="create-event-heading">Create event</h2>
    {(permissionChecking || permissionFailed) ? <div className="event-notice" role="alert">
      <p>{permissionChecking ? 'Checking your permissions…' : 'We couldn’t confirm leader access. Check your permissions to continue.'}</p>
      {permissionFailed && <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>}
    </div> : <form className="band-form event-form" onSubmit={submit} noValidate>
      {formError && <p className="event-notice" ref={notice} role="alert" tabIndex="-1">{formError}</p>}
      {timezoneError && <div className="event-notice" ref={timezoneNotice} role="alert" tabIndex="-1">
        <p>{timezoneError}</p>
        <button type="button" disabled={locked} onClick={retryTimezone}>Retry timezone detection</button>
      </div>}
      <MutationRecovery mutation={mutation} pending={pending} onRetry={() => submit({ preventDefault() {} })} onReload={reloadLatest} />
      <label htmlFor="event-name">Name</label>
      <input id="event-name" {...fieldProps('name')} />{errors.name && <p id="name-error">{errors.name}</p>}
      <label htmlFor="event-type">Type</label>
      <select id="event-type" {...fieldProps('type')}><option value="">Choose a type</option><option value="rehearsal">Rehearsal</option><option value="performance">Performance</option></select>{errors.type && <p id="type-error">{errors.type}</p>}
      <label htmlFor="event-date">Date</label>
      <input id="event-date" type="date" {...fieldProps('date')} />{errors.date && <p id="date-error">{errors.date}</p>}
      <label htmlFor="event-start-time">Start time</label>
      <input id="event-start-time" type="time" step="60" {...fieldProps('startTime')} />{errors.startTime && <p id="startTime-error">{errors.startTime}</p>}
      <label htmlFor="event-end-time">End time</label>
      <input id="event-end-time" type="time" step="60" {...fieldProps('endTime')} />{errors.endTime && <p id="endTime-error">{errors.endTime}</p>}
      <label htmlFor="event-location">Location</label>
      <input id="event-location" {...fieldProps('location')} />{errors.location && <p id="location-error">{errors.location}</p>}
      <label htmlFor="event-description">Description (optional)</label>
      <textarea id="event-description" {...fieldProps('description')} />{errors.description && <p id="description-error">{errors.description}</p>}

      <div className="event-visibility-field">
        <label className="checkbox-field" htmlFor="event-hide-from-uninvited">
          <input
            id="event-hide-from-uninvited"
            type="checkbox"
            checked={hideFromUninvited}
            disabled={locked || mutation.locked}
            aria-describedby="event-hide-from-uninvited-hint"
            onChange={(event) => {
              setHideFromUninvited(event.target.checked)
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
        bandVersion={version}
        slots={slots}
        onSlotsChange={setSlots}
        slotErrors={slotErrors}
        onClearSlotError={clearSlotError}
        lineupError={lineupError}
        disabled={locked || mutation.locked}
        onCustomInstrumentSaved={handleCustomInstrumentSaved}
        onCustomUnresolvedChange={handleCustomUnresolvedChange}
        onDenied={handleLeaderDenied}
        onReloadLatest={reloadLatest}
        slotRefs={slotRefs}
      />

      <p className="field-hint event-submit-hint">
        Saving creates this event and sends invitations to selected musicians in one action. Empty slots are allowed.
      </p>
      <div className="form-actions">
        <button type="submit" disabled={mutation.locked || locked || Boolean(timezoneError)}>
          {pending ? 'Saving and sending invitations…' : 'Save and send invitations'}
        </button>
        <button type="button" disabled={locked} onClick={() => navigate(`/bands/${band.bandId}`)}>Cancel</button>
      </div>
      {pending && <p className="event-notice" role="status">Saving event and sending invitations…</p>}
    </form>}
    <UnsavedNavigationDialog unresolved={unresolved} blocker={blocker} pending={pending} />
  </section>
}

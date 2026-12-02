import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../../app/sessionContext.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { bandKeys, checkBand, checkBands, clearBandResources, removeBandAccess } from '../bands/queries.js'
import { detectBrowserTimezone, eventTimezoneOptions, timezoneLabel } from '../events/eventForm.js'
import { LineupEditor } from '../events/LineupEditor.jsx'
import {
  createTemplateLineupSlots,
  hasSelectedMusicians,
  isLineupDirty,
  mapSlotValidationDetails,
  normalizeLineupSlots,
  validateLineupSlots,
} from '../events/lineupForm.js'
import { createPoll } from './api.js'
import {
  createEmptyPollOption,
  emptyPollValues,
  isPollOptionsDirty,
  mapOptionValidationDetails,
  normalizePollOptions,
  normalizePollValues,
  pollFieldNames,
  validatePollOptions,
  validatePollValues,
} from './pollForm.js'
import { PollOptionsEditor } from './PollOptionsEditor.jsx'
import { cacheCreatedPoll } from './queries.js'

const timezoneOptions = eventTimezoneOptions()

export function CreatePoll({ band }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const [version, setVersion] = useState(band.version)
  const [initialValues, setInitialValues] = useState(() => ({ ...emptyPollValues, timezone: detectBrowserTimezone() }))
  const [values, setValues] = useState(() => ({ ...initialValues }))
  const [hideFromUninvited, setHideFromUninvited] = useState(false)
  const [baselineSlots, setBaselineSlots] = useState(() => createTemplateLineupSlots(band.instrumentation))
  const [slots, setSlots] = useState(() => baselineSlots.map((slot) => ({ ...slot })))
  const [baselineOptions, setBaselineOptions] = useState(() => [createEmptyPollOption()])
  const [options, setOptions] = useState(() => baselineOptions.map((option) => ({ ...option })))
  const [touched, setTouched] = useState({})
  const [errors, setErrors] = useState({})
  const [optionErrors, setOptionErrors] = useState({})
  const [optionsError, setOptionsError] = useState(null)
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
  const optionRefs = useRef(new Map())
  const focusTargetRef = useRef(null)
  const notice = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const dirty =
    JSON.stringify(normalizePollValues(values)) !== JSON.stringify(normalizePollValues(initialValues)) ||
    hideFromUninvited !== false ||
    isLineupDirty(slots, baselineSlots) ||
    isPollOptionsDirty(options, baselineOptions)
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
  useEffect(() => {
    if (!focusRequest || pending) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (!target) return
    if (target.type === 'field') fields.current[target.field]?.focus()
    else if (target.type === 'option') optionRefs.current.get(`${target.key}:${target.part}`)?.focus()
    else if (target.type === 'slot') slotRefs.current.get(`${target.key}:${target.part}`)?.focus()
  }, [focusRequest, pending])

  function validate(nextValues, changed) {
    const next = validatePollValues(nextValues)
    setErrors(() => Object.fromEntries(Object.entries(next).filter(([field]) => touched[field] || changed === null || field === changed)))
    return next
  }
  function change(field, value) {
    const next = { ...values, [field]: value }
    setValues(next)
    setFormError(null)
    if (field === 'timezone') {
      setOptionsError(null)
      setOptionErrors({})
    }
    if (touched[field]) validate(next, field)
  }
  function blur(field) {
    setTouched((current) => ({ ...current, [field]: true }))
    const next = validatePollValues(values)
    setErrors((current) => ({ ...current, ...(next[field] ? { [field]: next[field] } : { [field]: undefined }) }))
  }

  function clearOptionError(optionKey, part) {
    setOptionsError(null)
    setFormError(null)
    if (optionKey === null) {
      setOptionErrors({})
      return
    }
    setOptionErrors((current) => {
      if (!current[optionKey]) return current
      if (!part) {
        const { [optionKey]: _removed, ...rest } = current
        return rest
      }
      if (!current[optionKey][part]) return current
      const { [part]: _removed, ...restOption } = current[optionKey]
      if (Object.keys(restOption).length === 0) {
        const { [optionKey]: _deleted, ...rest } = current
        return rest
      }
      return { ...current, [optionKey]: restOption }
    })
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
    navigate(`/bands/${band.bandId}`, { replace: true, state: { pollPermissionNotice: true } })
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
      const nextInitial = { ...emptyPollValues, timezone: detectBrowserTimezone() }
      const nextSlots = createTemplateLineupSlots(latest.instrumentation)
      const nextOptions = [createEmptyPollOption()]
      setVersion(latest.version)
      setInitialValues(nextInitial)
      setValues({ ...nextInitial })
      setHideFromUninvited(false)
      setBaselineSlots(nextSlots)
      setSlots(nextSlots.map((slot) => ({ ...slot })))
      setBaselineOptions(nextOptions)
      setOptions(nextOptions.map((option) => ({ ...option })))
      setErrors({}); setTouched({})
      setOptionErrors({}); setOptionsError(null)
      setSlotErrors({}); setLineupError(null); setFormError(null); setRetryAt(null)
      setReloadCount((value) => value + 1)
    }
  }

  async function submit(event) {
    event.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || permissionChecking || permissionFailed) return
    if (retryAt && Date.now() < retryAt) { notice.current?.focus(); return }

    const nextErrors = mutation.isRetry() ? {} : validatePollValues(values)
    const optionValidation = mutation.isRetry()
      ? { optionsError: null, optionErrors: {}, firstInvalid: null }
      : validatePollOptions(options, values.timezone)
    const lineupValidation = mutation.isRetry()
      ? { lineupError: null, slotErrors: {}, firstInvalid: null }
      : validateLineupSlots(slots, band.instruments, band.members)
    if (!mutation.isRetry() && !lineupValidation.lineupError && !hasSelectedMusicians(slots)) {
      lineupValidation.lineupError = 'Select at least one musician to invite.'
    }

    setTouched(Object.fromEntries(pollFieldNames.map((field) => [field, true])))
    setErrors(nextErrors)
    setOptionErrors(optionValidation.optionErrors)
    setOptionsError(optionValidation.optionsError)
    setSlotErrors(lineupValidation.slotErrors)
    setLineupError(lineupValidation.lineupError)
    setFormError(null)

    const invalidField = pollFieldNames.find((field) => nextErrors[field])
    if (invalidField) { fields.current[invalidField]?.focus(); return }
    if (optionValidation.firstInvalid) {
      optionRefs.current.get(`${optionValidation.firstInvalid.key}:${optionValidation.firstInvalid.part}`)?.focus()
      return
    }
    if (optionValidation.optionsError) return
    if (lineupValidation.firstInvalid) {
      slotRefs.current.get(`${lineupValidation.firstInvalid.key}:${lineupValidation.firstInvalid.part}`)?.focus()
      return
    }
    if (lineupValidation.lineupError) {
      if (slots[0]) slotRefs.current.get(`${slots[0].key}:user`)?.focus()
      return
    }

    submitting.current = true; setPending(true)
    const signal = lifetime.current.signal
    try {
      const created = await createPoll(
        mutation.request,
        band.bandId,
        {
          ...normalizePollValues(values),
          templateVersion: version,
          hideFromUninvited,
          slots: normalizeLineupSlots(slots),
          options: normalizePollOptions(options),
        },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      if (await cacheCreatedPoll(client, created, signal)) {
        allowNavigation()
        navigate(`/bands/${band.bandId}/polls/${created.pollId}`, { replace: true, state: { pollCreated: true } })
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
        const mapped = Object.fromEntries(details.filter((detail) => pollFieldNames.includes(detail.field)).map((detail) => [detail.field, detail.message]))
        const mappedOptions = mapOptionValidationDetails(details, options)
        const mappedSlots = mapSlotValidationDetails(details, slots)
        setErrors((current) => ({ ...current, ...mapped }))
        setOptionErrors(mappedOptions.optionErrors)
        setOptionsError(mappedOptions.optionsError)
        setSlotErrors(mappedSlots.slotErrors)
        setLineupError(mappedSlots.lineupError)
        const remaining = [
          ...details
            .filter((detail) => !pollFieldNames.includes(detail.field) &&
              detail.field !== 'options' && !detail.field?.startsWith('options.') &&
              detail.field !== 'slots' && !detail.field?.startsWith('slots.'))
            .map((detail) => detail.message),
          ...mappedOptions.unmappedMessages,
          ...mappedSlots.unmappedMessages,
        ]
        setFormError(remaining.join(' ') || (details.length ? null : 'Check the poll details, options, and lineup and try again.'))
        const firstField = pollFieldNames.find((field) => mapped[field])
        if (firstField) {
          focusTargetRef.current = { type: 'field', field: firstField }
          setFocusRequest((value) => value + 1)
        } else if (mappedOptions.firstInvalid) {
          focusTargetRef.current = { type: 'option', key: mappedOptions.firstInvalid.key, part: mappedOptions.firstInvalid.part }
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
        setFormError('We couldn’t create this poll or send invitations. Your details are still here.')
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

  return <section className="event-editor" aria-labelledby="create-poll-heading">
    <h2 id="create-poll-heading">Create rehearsal poll</h2>
    {(permissionChecking || permissionFailed) ? <div className="event-notice" role="alert">
      <p>{permissionChecking ? 'Checking your permissions…' : 'We couldn’t confirm leader access. Check your permissions to continue.'}</p>
      {permissionFailed && <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>}
    </div> : <form className="band-form event-form" onSubmit={submit} noValidate>
      {formError && <p className="event-notice" ref={notice} role="alert" tabIndex="-1">{formError}</p>}
      <MutationRecovery mutation={mutation} pending={pending} onRetry={() => submit({ preventDefault() {} })} onReload={reloadLatest} />
      <label htmlFor="poll-name">Name</label>
      <input id="poll-name" {...fieldProps('name')} />{errors.name && <p id="name-error">{errors.name}</p>}
      <label htmlFor="poll-location">Location</label>
      <input id="poll-location" {...fieldProps('location')} />{errors.location && <p id="location-error">{errors.location}</p>}
      <label htmlFor="poll-timezone">Poll timezone</label>
      <input id="poll-timezone" list="poll-timezones" autoComplete="off" {...fieldProps('timezone')} />
      <datalist id="poll-timezones">
        {timezoneOptions.map((timezone) => <option key={timezone} value={timezone} label={timezoneLabel(timezone)} />)}
      </datalist>
      <p className="event-field-hint" id="poll-timezone-hint">Search for a timezone and select its IANA name.</p>
      {errors.timezone && <p id="timezone-error">{errors.timezone}</p>}
      <label htmlFor="poll-description">Description (optional)</label>
      <textarea id="poll-description" {...fieldProps('description')} />{errors.description && <p id="description-error">{errors.description}</p>}

      <div className="event-visibility-field">
        <label className="checkbox-field" htmlFor="poll-hide-from-uninvited">
          <input
            id="poll-hide-from-uninvited"
            type="checkbox"
            checked={hideFromUninvited}
            disabled={locked || mutation.locked}
            aria-describedby="poll-hide-from-uninvited-hint"
            onChange={(event) => {
              setHideFromUninvited(event.target.checked)
              setFormError(null)
            }}
          />
          <span>Hide from uninvited band members</span>
        </label>
        <p id="poll-hide-from-uninvited-hint" className="field-hint">
          Only band leaders and invited musicians can see a hidden poll. This setting does not invite anyone or create a datebook entry.
        </p>
      </div>

      <PollOptionsEditor
        options={options}
        timezone={values.timezone}
        onOptionsChange={setOptions}
        optionErrors={optionErrors}
        onClearOptionError={clearOptionError}
        optionsError={optionsError}
        disabled={locked || mutation.locked}
        optionRefs={optionRefs}
      />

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
        description="Start from the band’s template with no musicians selected. Choose at least one musician to invite (up to 50 slots, including empty slots). Nothing is sent until you create the poll."
      />

      <p className="field-hint event-submit-hint">
        Creating this poll saves your options and queues preference-controlled poll invitations to selected musicians in one action. No scheduled rehearsal or datebook entry is created yet.
      </p>
      <div className="form-actions">
        <button type="submit" disabled={mutation.locked || locked}>
          {pending ? 'Creating poll and inviting musicians…' : 'Create poll and invite musicians'}
        </button>
        <button type="button" disabled={locked} onClick={() => navigate(`/bands/${band.bandId}`)}>Cancel</button>
      </div>
      {pending && <p className="event-notice" role="status">Creating poll and inviting musicians…</p>}
    </form>}
    <UnsavedNavigationDialog unresolved={unresolved} blocker={blocker} pending={pending} />
  </section>
}

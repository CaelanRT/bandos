import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { useSession } from '../../app/sessionContext.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { bandKeys, checkBand, checkBands, clearBandResources, removeBandAccess } from '../bands/queries.js'
import { eventTimezoneOptions, timezoneLabel } from '../events/eventForm.js'
import { LineupEditor } from '../events/LineupEditor.jsx'
import {
  hasSelectedMusicians,
  isLineupDirty,
  mapSlotValidationDetails,
  normalizeLineupSlots,
  validateLineupSlots,
} from '../events/lineupForm.js'
import { updatePoll } from './api.js'
import {
  changedPollValues,
  classifyPollOptionsImpact,
  createPollLineupSlots,
  createPollOptions,
  describePollSlotPendingChange,
  formatPollIssuedSlot,
  isPollOptionsDirty,
  mapOptionValidationDetails,
  normalizePollOptions,
  pollFieldNames,
  pollValues,
  summarizePollLineupChanges,
  validatePollOptions,
  validatePollValues,
} from './pollForm.js'
import { PollOptionsEditor } from './PollOptionsEditor.jsx'
import { cacheDeletedPoll, cacheUpdatedPoll, reloadPoll, usePoll } from './queries.js'

const timezoneOptions = eventTimezoneOptions()

export function EditPoll({ band, pollId, loadSource }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const detail = usePoll(band.bandId, pollId, loadSource)
  const poll = detail.data
  const [version, setVersion] = useState(null)
  const [bandVersion, setBandVersion] = useState(band.version)
  const [values, setValues] = useState(null)
  const [original, setOriginal] = useState(null)
  const [hideFromUninvited, setHideFromUninvited] = useState(false)
  const [originalHideFromUninvited, setOriginalHideFromUninvited] = useState(false)
  const [baselineSlots, setBaselineSlots] = useState([])
  const [slots, setSlots] = useState([])
  const [baselineOptions, setBaselineOptions] = useState([])
  const [options, setOptions] = useState([])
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

  const changedDetails = values !== null && original !== null ? changedPollValues(values, original) : {}
  const visibilityChanged = values !== null && hideFromUninvited !== originalHideFromUninvited
  const slotsChanged = values !== null && isLineupDirty(slots, baselineSlots)
  const optionsChanged = values !== null && isPollOptionsDirty(options, baselineOptions)
  const dirty = values !== null && original !== null && (
    Object.keys(changedDetails).length > 0 || visibilityChanged || slotsChanged || optionsChanged
  )
  const unresolved = mutation.unresolved || customUnresolvedKeys.length > 0
  const { blocker, allowNavigation } = useUnsavedNavigation(dirty || unresolved)

  if (band.version > bandVersion) {
    setBandVersion(band.version)
  }

  // Initialize local draft once so background/focus refetches (including vote-only saves) never overwrite edits.
  if (poll && poll.canManage !== false && poll.state === 'open' && values === null && !permissionChecking && !permissionFailed) {
    const initial = pollValues(poll)
    const initialSlots = createPollLineupSlots(poll.slots, poll.responses, poll.options.length)
    const initialOptions = createPollOptions(poll.options)
    setValues(initial)
    setOriginal(initial)
    setVersion(poll.version)
    setHideFromUninvited(poll.hideFromUninvited)
    setOriginalHideFromUninvited(poll.hideFromUninvited)
    setBaselineSlots(initialSlots)
    setSlots(initialSlots.map((slot) => ({ ...slot })))
    setBaselineOptions(initialOptions)
    setOptions(initialOptions.map((option) => ({ ...option })))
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

  useEffect(() => {
    if (poll === null) {
      allowNavigation()
      navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true })
    } else if (poll && poll.canManage === false) {
      allowNavigation()
      navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true, state: { pollPermissionNotice: true } })
    } else if (poll && poll.state !== 'open') {
      allowNavigation()
      navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true, state: { pollClosedNotice: true } })
    }
  }, [allowNavigation, band.bandId, navigate, poll, pollId])

  function clearDraft() {
    setValues(null)
    setOriginal(null)
    setVersion(null)
    setHideFromUninvited(false)
    setOriginalHideFromUninvited(false)
    setBaselineSlots([])
    setSlots([])
    setBaselineOptions([])
    setOptions([])
    setErrors({})
    setTouched({})
    setOptionErrors({})
    setOptionsError(null)
    setSlotErrors({})
    setLineupError(null)
    setFormError(null)
    setRetryAt(null)
  }

  function validate(nextValues, changed) {
    const next = validatePollValues(nextValues)
    setErrors(Object.fromEntries(Object.entries(next).filter(([field]) => touched[field] || changed === null || field === changed)))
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
    navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true, state: { pollPermissionNotice: true } })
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
    const latest = await reloadPoll(client, authenticatedRequest, band.bandId, pollId, signal)
    if (signal.aborted) throw new Error('Closed')
    const latestBand = await checkBand(client, authenticatedRequest, band.bandId, signal, true).catch(() => null)
    if (signal.aborted) throw new Error('Closed')
    if (latestBand) setBandVersion(latestBand.version)
    if (latest && latest.state === 'open' && latest.canManage !== false) {
      const initial = pollValues(latest)
      const initialSlots = createPollLineupSlots(latest.slots, latest.responses, latest.options.length)
      const initialOptions = createPollOptions(latest.options)
      setValues(initial)
      setOriginal(initial)
      setVersion(latest.version)
      setHideFromUninvited(latest.hideFromUninvited)
      setOriginalHideFromUninvited(latest.hideFromUninvited)
      setBaselineSlots(initialSlots)
      setSlots(initialSlots.map((slot) => ({ ...slot })))
      setBaselineOptions(initialOptions)
      setOptions(initialOptions.map((option) => ({ ...option })))
      setErrors({}); setTouched({})
      setOptionErrors({}); setOptionsError(null)
      setSlotErrors({}); setLineupError(null); setFormError(null); setRetryAt(null)
      setReloadCount((value) => value + 1)
    }
  }

  async function submit(formEvent) {
    formEvent.preventDefault()
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || permissionChecking || permissionFailed || (!dirty && !mutation.isRetry())) return
    if (retryAt && Date.now() < retryAt) { notice.current?.focus(); return }

    const nextErrors = mutation.isRetry() ? {} : validatePollValues(values)
    const shouldValidateOptions = !mutation.isRetry() && (optionsChanged || Boolean(changedDetails.timezone))
    const optionValidation = shouldValidateOptions
      ? validatePollOptions(options, values.timezone)
      : { optionsError: null, optionErrors: {}, firstInvalid: null }
    const lineupValidation = (mutation.isRetry() || !slotsChanged)
      ? { lineupError: null, slotErrors: {}, firstInvalid: null }
      : validateLineupSlots(slots, band.instruments, band.members)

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
    if (lineupValidation.lineupError) return

    submitting.current = true; setPending(true)
    const signal = lifetime.current.signal
    const body = {
      expectedVersion: version,
      ...changedDetails,
      ...(visibilityChanged ? { hideFromUninvited } : {}),
      ...(slotsChanged ? { slots: normalizeLineupSlots(slots) } : {}),
      ...(optionsChanged ? { options: normalizePollOptions(options) } : {}),
    }
    try {
      const updated = await updatePoll(mutation.request, band.bandId, pollId, body, signal)
      if (signal.aborted) return
      mutation.complete()
      if (await cacheUpdatedPoll(client, updated, signal)) {
        allowNavigation()
        navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true, state: { pollSaved: true } })
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        clearDraft()
        await removeBandAccess(client, band.bandId, signal)
      } else if (error.code === 'POLL_CLOSED') {
        clearDraft()
        await reloadPoll(client, authenticatedRequest, band.bandId, pollId, signal).catch(() => undefined)
        if (signal.aborted) return
        allowNavigation()
        navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true, state: { pollClosedNotice: true } })
      } else if (error.code === 'POLL_NOT_FOUND' || error.code === 'NOT_FOUND') {
        clearDraft()
        await cacheDeletedPoll(client, band.bandId, pollId, signal)
        if (signal.aborted) return
        allowNavigation()
        navigate(`/bands/${band.bandId}/polls/${pollId}`, { replace: true })
      } else if (error.code === 'LEADER_REQUIRED') {
        await handleLeaderDenied(signal)
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const mapped = Object.fromEntries(details.filter((item) => pollFieldNames.includes(item.field)).map((item) => [item.field, item.message]))
        const mappedOptions = mapOptionValidationDetails(details, options)
        const mappedSlots = mapSlotValidationDetails(details, slots)
        setErrors((current) => ({ ...current, ...mapped }))
        setOptionErrors(mappedOptions.optionErrors)
        setOptionsError(mappedOptions.optionsError)
        setSlotErrors(mappedSlots.slotErrors)
        setLineupError(mappedSlots.lineupError)
        const remaining = [
          ...details
            .filter((item) => !pollFieldNames.includes(item.field) &&
              item.field !== 'options' && !item.field?.startsWith('options.') &&
              item.field !== 'slots' && !item.field?.startsWith('slots.'))
            .map((item) => item.message),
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
        setFormError('We couldn’t save this poll. Your changes are still here and no updates were sent.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  if (detail.error?.code === 'BAND_NOT_FOUND') return <p className="event-notice" role="status">Checking band access…</p>
  if (permissionChecking || permissionFailed) {
    return <section className="event-editor" aria-labelledby="edit-poll-heading">
      <h2 id="edit-poll-heading">Edit rehearsal poll</h2>
      <div className="event-notice" role="alert">
        <p>{permissionChecking ? 'Checking your permissions…' : 'We couldn’t confirm leader access. Check your permissions to continue.'}</p>
        {permissionFailed && <button type="button" onClick={() => refreshPermission(undefined, true)}>Retry permissions</button>}
      </div>
    </section>
  }
  if (detail.isError && values === null) {
    return <div className="event-notice" role="alert">
      <p>We couldn’t load this poll.</p>
      <button type="button" disabled={detail.isFetching} onClick={() => detail.refetch()}>
        {detail.isFetching ? 'Retrying…' : 'Retry'}
      </button>
    </div>
  }
  if (detail.isPending || values === null) return <p className="event-notice" role="status">Loading poll…</p>

  const locked = pending || permissionChecking || permissionFailed
  const optionsImpact = classifyPollOptionsImpact(options, baselineOptions, values.timezone, original.timezone)
  const lineupChanges = slotsChanged ? summarizePollLineupChanges(slots, baselineSlots, band.members, band.instruments) : []
  const emptyLineup = !hasSelectedMusicians(slots)
  const metadataOnly = !optionsImpact.triggersUpdateEmails && !slotsChanged &&
    (Object.keys(changedDetails).length > 0 || visibilityChanged) && optionsImpact.timezoneImpact !== 'invalid'

  const fieldProps = (field) => ({
    ref: (element) => { fields.current[field] = element }, name: field, value: values[field], disabled: locked || mutation.locked,
    'aria-invalid': Boolean(errors[field]), 'aria-describedby': errors[field] ? `${field}-error` : undefined,
    onChange: (input) => change(field, input.target.value), onBlur: () => blur(field),
  })

  return <section className="event-editor" aria-labelledby="edit-poll-heading">
    <h2 id="edit-poll-heading">Edit rehearsal poll</h2>
    <form className="band-form event-form" onSubmit={submit} noValidate>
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
      <p className="field-hint event-schedule-hint">
        Meaningful timezone changes that shift option instants start new option revisions requiring fresh answers and send poll update emails on save. Label-only timezone aliases that keep the same local times and instants retain existing answers.
      </p>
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
            onChange={(input) => {
              setHideFromUninvited(input.target.checked)
              setFormError(null)
            }}
          />
          <span>Hide from uninvited band members</span>
        </label>
        <p id="poll-hide-from-uninvited-hint" className="field-hint">
          Only band leaders and invited musicians can see a hidden poll. Changing visibility does not invite anyone or add a datebook entry.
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
        showRevisionStatus
        optionRefs={optionRefs}
      />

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
        describePendingChange={describePollSlotPendingChange}
        formatIssued={formatPollIssuedSlot}
        onCustomInstrumentSaved={handleCustomInstrumentSaved}
        onCustomUnresolvedChange={handleCustomUnresolvedChange}
        onDenied={handleLeaderDenied}
        onReloadLatest={reloadBandLatest}
        slotRefs={slotRefs}
        description="Edit this poll’s lineup locally without changing the band’s instrumentation. Added, removed, and replaced musicians stay local until you save."
      />

      {dirty && (
        <section className="event-change-review" aria-label="Pending changes">
          <h3>Pending changes</h3>
          {optionsImpact.timezoneImpact === 'meaningful' && (
            <p>
              Changing the poll timezone shifts option instants: affected options start new revisions requiring fresh answers, and retained invitees will receive a preference-controlled poll update email on save.
            </p>
          )}
          {optionsImpact.timezoneImpact === 'alias' && (
            <p>
              This timezone alias keeps the same local times and scheduled instants. Existing answers will be retained and no poll update emails will be sent for this timezone change.
            </p>
          )}
          {optionsImpact.triggersUpdateEmails && (
            <p>
              Options on save:
              {optionsImpact.addedCount > 0 ? ` ${optionsImpact.addedCount} added (needs answers);` : ''}
              {optionsImpact.changedCount > 0 ? ` ${optionsImpact.changedCount} changed (new revision, needs fresh answers);` : ''}
              {optionsImpact.removedCount > 0 ? ` ${optionsImpact.removedCount} deleted (removes active answer column);` : ''}
              {optionsImpact.unchangedCount > 0 ? ` ${optionsImpact.unchangedCount} unchanged (retains answers).` : ''}
              {' '}Retained invitees receive one preference-controlled poll update email on save.
            </p>
          )}
          {metadataOnly && optionsImpact.timezoneImpact !== 'alias' && (
            <p>
              Metadata and visibility edits retain existing answers and do not send an extra email notification.
            </p>
          )}
          {visibilityChanged && (
            <p>
              {hideFromUninvited
                ? 'Visibility: will hide this poll from uninvited band members on save.'
                : 'Visibility: will make this poll visible to all band members on save.'}
            </p>
          )}
          {lineupChanges.length > 0 && (
            <ul>
              {lineupChanges.map((item, index) => <li key={index}>{item}</li>)}
            </ul>
          )}
          {emptyLineup && (
            <p>
              No musicians will be invited after saving. The poll will remain open, and cannot be finalized until at least one musician is invited or the poll is cancelled.
            </p>
          )}
          <p className="field-hint">All changes stay private until you save.</p>
        </section>
      )}

      <p className="field-hint event-submit-hint">
        Saving updates this poll atomically: option additions, changes, deletions, and meaningful timezone shifts queue one preference-controlled poll update per retained invitee; added or replaced musicians receive new invitations; removed musicians receive removal notices without leaving the band. Metadata-only edits send no extra email category.
      </p>
      <div className="form-actions">
        <button type="submit" disabled={mutation.locked || locked || !dirty}>
          {pending ? 'Saving changes…' : 'Save changes'}
        </button>
        <button type="button" disabled={locked} onClick={() => navigate(`/bands/${band.bandId}/polls/${pollId}`)}>Cancel</button>
      </div>
      {pending && <p className="event-notice" role="status">Saving changes…</p>}
    </form>
    <UnsavedNavigationDialog unresolved={unresolved} blocker={blocker} pending={pending} />
  </section>
}

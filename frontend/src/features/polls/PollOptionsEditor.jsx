import { useEffect, useRef, useState } from 'react'
import {
  createEmptyPollOption,
  evaluatePollOption,
  isPollOptionElapsed,
  MAX_POLL_OPTIONS,
} from './pollForm.js'

export function PollOptionsEditor({
  options,
  timezone,
  onOptionsChange,
  optionErrors = {},
  onClearOptionError,
  optionsError = null,
  disabled = false,
  showRevisionStatus = false,
  optionRefs,
  now,
}) {
  const [focusRequest, setFocusRequest] = useState(0)
  const focusTargetRef = useRef(null)
  const addButtonRef = useRef(null)

  useEffect(() => {
    if (!focusRequest) return
    const target = focusTargetRef.current
    focusTargetRef.current = null
    if (!target) return
    if (target.type === 'option') optionRefs?.current?.get(`${target.key}:${target.part}`)?.focus()
    else if (target.type === 'add') addButtonRef.current?.focus()
  }, [focusRequest, optionRefs])

  function requestFocus(target) {
    focusTargetRef.current = target
    setFocusRequest((value) => value + 1)
  }

  function setOptionRef(key, part) {
    const id = `${key}:${part}`
    return (node) => {
      if (!optionRefs?.current) return
      if (node) optionRefs.current.set(id, node)
      else optionRefs.current.delete(id)
    }
  }

  function handleFieldChange(optionKey, field, value) {
    onOptionsChange((current) => current.map((option) =>
      option.key !== optionKey ? option : { ...option, [field]: value },
    ))
    onClearOptionError?.(optionKey, field)
  }

  function handleAddOption() {
    if (disabled || options.length >= MAX_POLL_OPTIONS) return
    const row = createEmptyPollOption()
    onOptionsChange((current) => [...current, row])
    onClearOptionError?.(null, null)
    requestFocus({ type: 'option', key: row.key, part: 'date' })
  }

  function handleRemoveOption(index) {
    if (disabled || options.length <= 1) return
    const removed = options[index]
    if (!removed) return
    const nextOptions = options.filter((_, currentIndex) => currentIndex !== index)
    onOptionsChange(nextOptions)
    onClearOptionError?.(removed.key)
    const targetOption = nextOptions[Math.min(index, nextOptions.length - 1)]
    if (targetOption) requestFocus({ type: 'option', key: targetOption.key, part: 'date' })
    else requestFocus({ type: 'add' })
  }

  function optionStatusText(option) {
    if (!showRevisionStatus) return null
    if (option.optionId === null) {
      return {
        changed: true,
        text: 'New option — musicians will need to answer this option after you save.',
      }
    }
    const evaluated = evaluatePollOption(option, timezone)
    const elapsed = isPollOptionElapsed(option, now)
    if (evaluated.changed) {
      return {
        changed: true,
        text: `Changed option (was rev ${option.revision}) — starts a new revision requiring fresh answers after you save.`,
      }
    }
    if (elapsed) {
      return {
        changed: false,
        text: `Unchanged (rev ${option.revision}) — elapsed; may remain on this open poll with existing answers retained (cannot be finalized).`,
      }
    }
    return {
      changed: false,
      text: `Unchanged (rev ${option.revision}) — existing answers will be retained.`,
    }
  }

  return (
    <fieldset className="lineup-editor poll-options-editor">
      <legend>Proposed date and time options</legend>
      <p className="field-hint">
        Add 1 to {MAX_POLL_OPTIONS} distinct same-day options in the poll timezone.
        {showRevisionStatus
          ? ' New or changed options must be in the future; unchanged elapsed options may remain.'
          : ' All options must be in the future.'}
      </p>

      {optionsError && <p className="field-error" role="alert">{optionsError}</p>}

      <ol className="instrumentation-list poll-option-list">
        {options.map((option, index) => {
          const errors = optionErrors[option.key] ?? {}
          const dateId = `poll-option-${option.key}-date`
          const startId = `poll-option-${option.key}-start`
          const endId = `poll-option-${option.key}-end`
          const status = optionStatusText(option)

          return (
            <li
              key={option.key}
              className={`instrumentation-row poll-option-row${status?.changed ? ' lineup-slot-changed' : ''}`}
            >
              <div className="instrumentation-field">
                <label htmlFor={dateId}>Option {index + 1} date</label>
                <input
                  ref={setOptionRef(option.key, 'date')}
                  id={dateId}
                  type="date"
                  value={option.date}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.date)}
                  aria-describedby={errors.date ? `${dateId}-error` : undefined}
                  onChange={(event) => handleFieldChange(option.key, 'date', event.target.value)}
                />
                {errors.date && <p id={`${dateId}-error`} className="field-error">{errors.date}</p>}
              </div>

              <div className="instrumentation-field">
                <label htmlFor={startId}>Option {index + 1} start time</label>
                <input
                  ref={setOptionRef(option.key, 'startTime')}
                  id={startId}
                  type="time"
                  step="60"
                  value={option.startTime}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.startTime)}
                  aria-describedby={errors.startTime ? `${startId}-error` : undefined}
                  onChange={(event) => handleFieldChange(option.key, 'startTime', event.target.value)}
                />
                {errors.startTime && <p id={`${startId}-error`} className="field-error">{errors.startTime}</p>}
              </div>

              <div className="instrumentation-field">
                <label htmlFor={endId}>Option {index + 1} end time</label>
                <input
                  ref={setOptionRef(option.key, 'endTime')}
                  id={endId}
                  type="time"
                  step="60"
                  value={option.endTime}
                  disabled={disabled}
                  aria-invalid={Boolean(errors.endTime)}
                  aria-describedby={errors.endTime ? `${endId}-error` : undefined}
                  onChange={(event) => handleFieldChange(option.key, 'endTime', event.target.value)}
                />
                {errors.endTime && <p id={`${endId}-error`} className="field-error">{errors.endTime}</p>}
              </div>

              <div className="instrumentation-row-actions">
                <button
                  ref={setOptionRef(option.key, 'remove')}
                  type="button"
                  disabled={disabled || options.length <= 1}
                  aria-label={`Remove option ${index + 1}`}
                  onClick={() => handleRemoveOption(index)}
                >
                  Remove
                </button>
              </div>

              {status && (
                <div className="lineup-slot-meta">
                  <p className={status.changed ? 'lineup-slot-pending' : 'field-hint'}>{status.text}</p>
                </div>
              )}
            </li>
          )
        })}
      </ol>

      <div className="instrumentation-actions">
        <button
          ref={addButtonRef}
          type="button"
          disabled={disabled || options.length >= MAX_POLL_OPTIONS}
          onClick={handleAddOption}
        >
          Add option
        </button>
        <p className="field-hint">
          {options.length >= MAX_POLL_OPTIONS
            ? `Maximum of ${MAX_POLL_OPTIONS} options reached.`
            : `${options.length} of ${MAX_POLL_OPTIONS} options used (at least 1 required).`}
        </p>
      </div>
    </fieldset>
  )
}

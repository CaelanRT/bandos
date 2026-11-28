import { useEffect, useId, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { composeValidators, maxLength, required } from '../../utils/validation.js'
import { addInstrument } from './api.js'
import { cacheSavedBand, checkBand, removeBandAccess } from './queries.js'

const validateInstrumentName = composeValidators(required('Enter an instrument name.'), maxLength(50))

export function AddCustomInstrument({
  bandId,
  expectedVersion,
  existingInstruments = [],
  disabled = false,
  buttonLabel = 'Add custom instrument',
  ariaLabel,
  onSaved,
  onDenied,
  onReloadLatest,
  onUnresolvedChange,
}) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const [open, setOpen] = useState(false)
  const [name, setName] = useState('')
  const [touched, setTouched] = useState(false)
  const [fieldError, setFieldError] = useState(null)
  const [formError, setFormError] = useState(null)
  const [pending, setPending] = useState(false)
  const [retryAt, setRetryAt] = useState(null)
  const [focusRequest, setFocusRequest] = useState(0)
  const inputId = useId()
  const titleId = useId()
  const descriptionId = useId()
  const dialog = useRef(null)
  const trigger = useRef(null)
  const input = useRef(null)
  const notice = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  const onUnresolvedChangeRef = useRef(onUnresolvedChange)
  useEffect(() => {
    onUnresolvedChangeRef.current = onUnresolvedChange
  }, [onUnresolvedChange])

  useEffect(() => {
    onUnresolvedChangeRef.current?.(mutation.unresolved)
  }, [mutation.unresolved])

  useEffect(() => {
    if (!open) return
    const element = dialog.current
    const previous = trigger.current
    element.showModal()
    input.current?.focus()
    return () => {
      element.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [open])

  useEffect(() => {
    if (formError) notice.current?.focus()
  }, [formError])

  useEffect(() => {
    if (focusRequest && !pending && open) input.current?.focus()
  }, [focusRequest, pending, open])

  function openDialog() {
    if (disabled || pending) return
    setName('')
    setTouched(false)
    setFieldError(null)
    setFormError(null)
    setRetryAt(null)
    setOpen(true)
  }

  function closeDialog() {
    if (submitting.current || mutation.unresolved) return
    if (mutation.locked) mutation.complete()
    setOpen(false)
  }

  async function reloadLatest() {
    if (onReloadLatest) {
      await onReloadLatest()
    } else {
      await checkBand(client, authenticatedRequest, bandId, lifetime.current.signal, true)
    }
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    setOpen(false)
  }

  async function submit() {
    if (mutation.locked && !mutation.isRetry()) return
    if (disabled || submitting.current) return
    if (retryAt && Date.now() < retryAt) {
      notice.current?.focus()
      return
    }

    const normalized = name.trim()
    if (!mutation.isRetry()) {
      const error = validateInstrumentName(normalized)
      setTouched(true)
      setFieldError(error)
      setFormError(null)
      if (error) {
        input.current?.focus()
        return
      }
    }

    submitting.current = true
    setPending(true)
    const signal = lifetime.current.signal
    try {
      const { instrument, band } = await addInstrument(
        mutation.request,
        bandId,
        { name: normalized, expectedVersion },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      const reused = existingInstruments.some((item) => item.instrumentId === instrument.instrumentId)
      if (await cacheSavedBand(client, band, signal)) {
        setOpen(false)
        onSaved?.({ instrument, band, reused })
      }
    } catch (error) {
      if (signal.aborted || error.name === 'AbortError' || error.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(error)) return
      if (error.code === 'BAND_NOT_FOUND') {
        setOpen(false)
        await removeBandAccess(client, bandId, signal)
      } else if (error.code === 'LEADER_REQUIRED') {
        setOpen(false)
        await onDenied?.(signal)
      } else if (error.code === 'VALIDATION_ERROR') {
        const details = Array.isArray(error.details) ? error.details : []
        const nameError = details.find((detail) => detail.field === 'name')?.message ?? null
        const remaining = details
          .filter((detail) => detail.field !== 'name' && detail.message)
          .map((detail) => detail.message)
        setFieldError(nameError)
        setFormError(remaining.join(' ') || (details.length ? null : 'Check the instrument name and try again.'))
        if (nameError) setFocusRequest((value) => value + 1)
      } else if (error.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(error.retryAt ?? null)
        setFormError(error.retryAt
          ? `Too many attempts. Try again after ${new Date(error.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else {
        setFormError('We couldn’t save that custom instrument. Your entered name is still here; try again.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setPending(false)
    }
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="custom-instrument-trigger"
        disabled={disabled || pending}
        aria-label={ariaLabel}
        onClick={openDialog}
      >
        {buttonLabel}
      </button>
      {open && (
        <dialog
          ref={dialog}
          className="custom-instrument-dialog"
          aria-labelledby={titleId}
          aria-describedby={descriptionId}
          onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
          onCancel={(event) => {
            event.preventDefault()
            closeDialog()
          }}
        >
          <h2 id={titleId}>Add custom instrument</h2>
          <p id={descriptionId}>
            Custom instruments are saved to this band’s catalog immediately and remain available even if you cancel this form.
          </p>
          {formError && <p ref={notice} role="alert" tabIndex="-1">{formError}</p>}
          <MutationRecovery
            mutation={mutation}
            pending={pending}
            onRetry={() => submit()}
            onReload={reloadLatest}
          />
          <div className="custom-instrument-field">
            <label htmlFor={inputId}>Custom instrument name</label>
            <input
              ref={input}
              id={inputId}
              name="customInstrumentName"
              value={name}
              disabled={pending || mutation.locked}
              aria-invalid={Boolean(fieldError)}
              aria-describedby={`${inputId}-hint${fieldError ? ` ${inputId}-error` : ''}`}
              onBlur={() => {
                setTouched(true)
                setFieldError(validateInstrumentName(name.trim()))
              }}
              onChange={(event) => {
                setName(event.target.value)
                setFormError(null)
                if (touched) setFieldError(validateInstrumentName(event.target.value.trim()))
              }}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault()
                  void submit()
                }
              }}
            />
            <p id={`${inputId}-hint`} className="field-hint">
              1–50 characters. Matching names reuse the existing band instrument.
            </p>
            {fieldError && <p id={`${inputId}-error`} className="field-error">{fieldError}</p>}
          </div>
          {pending && <p role="status">Saving custom instrument…</p>}
          <div className="form-actions">
            <button type="button" disabled={pending || mutation.locked} onClick={submit}>
              {pending ? 'Saving…' : 'Save instrument'}
            </button>
            <button type="button" disabled={pending || mutation.unresolved} onClick={closeDialog}>
              Cancel
            </button>
          </div>
        </dialog>
      )}
    </>
  )
}

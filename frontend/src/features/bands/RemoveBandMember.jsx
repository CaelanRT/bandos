import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useUnsavedNavigation } from '../../app/useUnsavedNavigation.js'
import { UnsavedNavigationDialog } from '../../app/UnsavedNavigation.jsx'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { memberFullName, removeBandMember } from './api.js'
import { bandKeys, cacheSavedBand, checkBand, clearBandResources, removeBandAccess } from './queries.js'

export function RemoveBandMember({ band, member, onRemoved, onCancel, onDenied }) {
  const client = useQueryClient()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const [version, setVersion] = useState(band.version)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [retryAt, setRetryAt] = useState(null)
  const { blocker, allowNavigation } = useUnsavedNavigation(busy || mutation.unresolved)
  const dialog = useRef(null)
  const cancel = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)
  const fullName = memberFullName(member)

  if (!mutation.locked && version !== band.version) {
    setVersion(band.version)
  }

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    const element = dialog.current
    element?.showModal()
    cancel.current?.focus()
    return () => { element?.close() }
  }, [])

  async function reloadLatest() {
    const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (!latest) return
    setVersion(latest.version)
    if (!latest.members.some((item) => item.userId === member.userId)) {
      onCancel({ message: `${fullName} is no longer a member of this band.` })
      return
    }
    onCancel({ message: 'Latest band loaded. Review the roster before removing a member.' })
  }

  async function confirm() {
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || (retryAt && Date.now() < retryAt)) return
    submitting.current = true
    setBusy(true)
    setError(null)
    const signal = lifetime.current.signal
    try {
      const saved = await removeBandMember(
        mutation.request,
        band.bandId,
        member.userId,
        { expectedVersion: version },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      allowNavigation()
      if (await cacheSavedBand(client, saved, signal)) {
        onRemoved(member)
      }
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(failure)) return
      if (failure.code === 'BAND_NOT_FOUND') {
        allowNavigation()
        await removeBandAccess(client, band.bandId, signal)
      } else if (failure.code === 'LEADER_REQUIRED') {
        allowNavigation()
        await clearBandResources(client, band.bandId, signal)
        if (signal.aborted) return
        client.setQueryData(bandKeys.detail(band.bandId), (latest) => latest ? { ...latest, managementDenied: true } : latest)
        await onDenied()
      } else if (failure.code === 'USER_NOT_FOUND') {
        allowNavigation()
        onCancel({ error: `${fullName} is no longer a member of this band.` })
        void checkBand(client, authenticatedRequest, band.bandId, new AbortController().signal, true).catch(() => {})
      } else if (failure.code === 'TOO_MANY_ATTEMPTS') {
        setRetryAt(failure.retryAt ?? null)
        setError(failure.retryAt
          ? `Too many attempts. Try again after ${new Date(failure.retryAt).toLocaleTimeString()}.`
          : 'Too many attempts. Please wait before trying again.')
      } else if (failure.code === 'VALIDATION_ERROR') {
        setError(failure.details?.[0]?.message || 'This member could not be removed. Check the roster and try again.')
      } else {
        setError('The request was rejected. The roster was not changed.')
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  return <>
    <dialog
      ref={dialog}
      className="band-delete-dialog"
      aria-labelledby="remove-member-title"
      aria-describedby="remove-member-description"
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={(event) => {
        event.preventDefault()
        if (!submitting.current) onCancel()
      }}
    >
      <h2 id="remove-member-title">Remove {fullName}?</h2>
      <p id="remove-member-description">
        {fullName} (@{member.username}) will lose access to {band.name}. Their upcoming event invitations and open rehearsal poll assignments will be removed, and removal emails will be sent according to their notification preferences.
      </p>
      {busy && <p role="status">Removing member…</p>}
      {error && <p role="alert">{error}</p>}
      <MutationRecovery mutation={mutation} pending={busy} onRetry={() => confirm()} onReload={reloadLatest} />
      <div className="form-actions">
        <button ref={cancel} type="button" disabled={busy} onClick={() => onCancel()}>Cancel</button>
        <button className="band-delete-confirm" type="button" disabled={busy || mutation.locked} onClick={confirm}>
          Remove member
        </button>
      </div>
    </dialog>
    <UnsavedNavigationDialog blocker={blocker} pending={busy} unresolved={mutation.unresolved} />
  </>
}

import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { useSession } from '../../app/sessionContext.js'
import { useMutationIntent } from '../../mutations/useMutationIntent.js'
import { MutationRecovery } from '../../mutations/MutationRecovery.jsx'
import { memberFullName, sortMembers, transferOwnership } from './api.js'
import { bandKeys, clearBandResources, isBandQuery, checkBand, removeBandAccess } from './queries.js'

function isRetryBlocked(retryAt) {
  return Boolean(retryAt && Date.now() < retryAt)
}

export function TransferOwnership({ band, disabled, onDenied, onStateChange, allowNavigation }) {
  const client = useQueryClient()
  const navigate = useNavigate()
  const { authenticatedRequest } = useSession()
  const mutation = useMutationIntent(authenticatedRequest)
  const [selectedUserId, setSelectedUserId] = useState('')
  const [version, setVersion] = useState(band.version)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [retryAt, setRetryAt] = useState(null)
  const dialog = useRef(null)
  const cancel = useRef(null)
  const trigger = useRef(null)
  const submitting = useRef(false)
  const lifetime = useRef(null)

  const candidates = sortMembers(band.members.filter((member) => member.role !== 'leader'))
  const selectedMember = candidates.find((member) => String(member.userId) === selectedUserId) ?? null
  const selectedName = selectedMember ? memberFullName(selectedMember) : ''

  if (!mutation.locked && version !== band.version) {
    setVersion(band.version)
  }
  if (!mutation.locked && !open && selectedUserId !== '' && !selectedMember) {
    setSelectedUserId('')
  }

  useEffect(() => {
    onStateChange({ dirty: selectedUserId !== '', pending: busy, unresolved: mutation.unresolved })
  }, [selectedUserId, busy, mutation.unresolved, onStateChange])

  useEffect(() => {
    const controller = new AbortController()
    lifetime.current = controller
    return () => controller.abort()
  }, [])

  useEffect(() => {
    if (!open) return undefined
    const element = dialog.current
    const previous = trigger.current
    element?.showModal()
    cancel.current?.focus()
    return () => {
      element?.close()
      if (previous?.isConnected) previous.focus()
    }
  }, [open])

  async function reloadLatest() {
    const latest = await checkBand(client, authenticatedRequest, band.bandId, lifetime.current.signal, true)
    if (lifetime.current.signal.aborted) throw new Error('Closed')
    if (latest) setVersion(latest.version)
    setOpen(false)
  }

  async function confirm() {
    if (mutation.locked && !mutation.isRetry()) return
    if (submitting.current || disabled || !selectedMember || isRetryBlocked(retryAt)) return
    submitting.current = true
    setBusy(true)
    setError(null)
    const signal = lifetime.current.signal
    try {
      const saved = await transferOwnership(
        mutation.request,
        band.bandId,
        { userId: selectedMember.userId, expectedVersion: version },
        signal,
      )
      if (signal.aborted) return
      mutation.complete()
      await Promise.all([
        clearBandResources(client, saved.bandId, signal),
        client.cancelQueries({ queryKey: bandKeys.list }),
        client.cancelQueries({ queryKey: bandKeys.detail(saved.bandId) }),
      ])
      if (signal.aborted) return
      const { members: _members, instruments: _instruments, instrumentation: _instrumentation,
        defaultLineup: _defaultLineup, managementDenied: _denied, ...summary } = saved
      allowNavigation()
      await navigate(`/bands/${band.bandId}`, { replace: true, flushSync: true, state: { ownershipTransferredTo: selectedName } })
      client.setQueryData(bandKeys.detail(saved.bandId), saved)
      client.setQueryData(bandKeys.list, (bands = []) => [
        ...bands.filter((item) => item.bandId !== saved.bandId), summary,
      ])
      void client.invalidateQueries({ queryKey: bandKeys.list })
      void client.invalidateQueries({ predicate: (query) => isBandQuery(query, saved.bandId) && query.queryKey.length > 3 })
    } catch (failure) {
      if (signal.aborted || failure.name === 'AbortError' || failure.code === 'AUTHENTICATION_REQUIRED') return
      if (mutation.handleError(failure)) return
      if (failure.code === 'BAND_NOT_FOUND') {
        await removeBandAccess(client, band.bandId, signal)
      } else if (failure.code === 'LEADER_REQUIRED') {
        await onDenied(signal)
      } else if (failure.code === 'USER_NOT_FOUND') {
        setOpen(false)
        setSelectedUserId('')
        await checkBand(client, authenticatedRequest, band.bandId, signal, true).catch(() => {})
        if (!signal.aborted) setError('That member is no longer eligible for ownership transfer.')
      } else {
        setOpen(false)
        if (failure.code === 'TOO_MANY_ATTEMPTS') {
          setRetryAt(failure.retryAt ?? null)
          setError(failure.retryAt
            ? `Too many attempts. Try again after ${new Date(failure.retryAt).toLocaleTimeString()}.`
            : 'Too many attempts. Please wait before trying again.')
        } else if (failure.code === 'VALIDATION_ERROR') {
          setError(failure.details?.[0]?.message || 'Ownership could not be transferred. Choose another band member and try again.')
        } else {
          setError('The request was rejected. Ownership was not transferred.')
        }
      }
    } finally {
      submitting.current = false
      if (!signal.aborted) setBusy(false)
    }
  }

  const locked = disabled || busy || mutation.locked
  return <section className="band-transfer" aria-labelledby="transfer-heading">
    <h3 id="transfer-heading">Transfer ownership</h3>
    <p className="band-transfer-note">
      Choose another active, verified band member to become the sole band leader. Instrument eligibility is not required. You will remain a member, and existing event assignments and invitation statuses will not change.
    </p>
    {error && !open && <p role="alert">{error}</p>}
    {candidates.length === 0 ? <p className="band-transfer-empty">Add another member before transferring ownership.</p> : <div className="band-form">
      <label htmlFor="transfer-owner-select">New band leader</label>
      <select
        id="transfer-owner-select"
        value={selectedUserId}
        disabled={locked}
        onChange={(event) => {
          setSelectedUserId(event.target.value)
          setError(null)
        }}
      >
        <option value="">Select a member</option>
        {candidates.map((member) => (
          <option key={member.userId} value={String(member.userId)}>
            {memberFullName(member)} (@{member.username})
          </option>
        ))}
      </select>
      <div className="form-actions">
        <button
          ref={trigger}
          type="button"
          disabled={locked || !selectedMember}
          onClick={() => { setError(null); setOpen(true) }}
        >
          Transfer ownership
        </button>
      </div>
    </div>}
    {open && selectedMember && <dialog
      ref={dialog}
      className="band-delete-dialog"
      aria-labelledby="transfer-title"
      aria-describedby="transfer-description"
      onKeyDown={(event) => { if (event.key === 'Escape') event.stopPropagation() }}
      onCancel={(event) => { event.preventDefault(); if (!submitting.current) setOpen(false) }}
    >
      <h2 id="transfer-title">Transfer ownership to {selectedName}?</h2>
      <p id="transfer-description">
        {selectedName} (@{selectedMember.username}) will become the sole band leader with full management access. Your leader controls will be removed immediately and you will remain a member. Existing event assignments and invitation statuses will not change.
      </p>
      {busy && <p role="status">Transferring ownership…</p>}
      {error && <p role="alert">{error}</p>}
      <MutationRecovery mutation={mutation} pending={busy} onRetry={() => confirm()} onReload={reloadLatest} />
      <div className="form-actions">
        <button ref={cancel} type="button" disabled={busy} onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" disabled={busy || mutation.locked} onClick={confirm}>Transfer ownership</button>
      </div>
    </dialog>}
  </section>
}

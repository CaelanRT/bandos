import { useEffect } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useActivityQuery, userActivityRequest } from '../../app/activityQueries.js'
import { useSession } from '../../app/sessionContext.js'
import { INVALID_API_RESPONSE } from '../../api/errors.js'
import { pollKeys, removeBandAccess } from '../bands/queries.js'
import { getPoll, getPolls } from './api.js'

const freshness = { staleTime: 0, refetchOnMount: true, refetchOnWindowFocus: true }

export function formatPollState(state) {
  if (state === 'open') return 'Open'
  if (state === 'finalized') return 'Finalized'
  return 'Cancelled'
}

function toPollSummary(poll) {
  return {
    pollId: poll.pollId,
    name: poll.name,
    state: poll.state,
    hideFromUninvited: poll.hideFromUninvited,
    finalizedEventId: poll.finalizedEventId,
    updatedAt: poll.updatedAt,
  }
}

function pruneAbsentPollDetails(client, bandId, polls) {
  if (!client) return
  const visibleIds = new Set(polls.map((poll) => poll.pollId))
  for (const [queryKey, data] of client.getQueriesData({ queryKey: ['private', 'band', bandId, 'poll'] })) {
    const cachedPollId = queryKey[4]
    if (typeof cachedPollId === 'number' && data !== null && data !== undefined && !visibleIds.has(cachedPollId)) {
      client.removeQueries({ queryKey, exact: true })
    }
  }
}

export function pollListOptions(request, bandId, client) {
  return {
    ...freshness,
    queryKey: pollKeys.list(bandId),
    enabled: bandId !== null,
    queryFn: async ({ signal, activity }) => {
      const polls = await getPolls(activity === 'user' ? userActivityRequest(request) : request, bandId, signal)
      pruneAbsentPollDetails(client, bandId, polls)
      return polls
    },
  }
}

export function usePolls(bandId, loadSource) {
  const { authenticatedRequest } = useSession()
  const client = useQueryClient()
  const query = useActivityQuery({ ...pollListOptions(authenticatedRequest, bandId, client), loadSource })

  useEffect(() => {
    if (bandId === null || query.error?.code !== 'BAND_NOT_FOUND') return undefined
    const controller = new AbortController()
    void removeBandAccess(client, bandId, controller.signal)
    return () => controller.abort()
  }, [bandId, client, query.error])

  return query
}

export function usePoll(bandId, pollId, loadSource) {
  const { authenticatedRequest } = useSession()
  const client = useQueryClient()
  const query = useActivityQuery({
    ...freshness,
    loadSource,
    queryKey: pollKeys.detail(bandId, pollId),
    enabled: bandId !== null && pollId !== null,
    queryFn: async ({ signal, activity }) => {
      try {
        const poll = await getPoll(activity === 'user' ? userActivityRequest(authenticatedRequest) : authenticatedRequest, bandId, pollId, signal)
        client.setQueryData(pollKeys.list(bandId), (polls) => polls?.map((item) =>
          item.pollId === poll.pollId ? toPollSummary(poll) : item))
        return poll
      } catch (error) {
        if (signal.aborted || !['POLL_NOT_FOUND', 'NOT_FOUND', INVALID_API_RESPONSE].includes(error.code)) throw error
        await client.cancelQueries({ queryKey: pollKeys.list(bandId) })
        if (signal.aborted) throw error
        client.setQueryData(pollKeys.detail(bandId, pollId), null)
        client.setQueryData(pollKeys.list(bandId), (polls) => polls?.filter((item) => item.pollId !== pollId))
        return null
      }
    },
  })

  useEffect(() => {
    if (bandId === null || query.error?.code !== 'BAND_NOT_FOUND') return undefined
    const controller = new AbortController()
    void removeBandAccess(client, bandId, controller.signal)
    return () => controller.abort()
  }, [bandId, client, query.error])

  return query
}

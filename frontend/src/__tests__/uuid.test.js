import { afterEach, describe, expect, it, vi } from 'vitest'
import { createUuid } from '../utils/uuid.js'

const UUID_V4_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

describe('createUuid', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  it('uses crypto.randomUUID when available', () => {
    const id = createUuid()
    expect(id).toMatch(UUID_V4_PATTERN)
  })

  it('falls back to crypto.getRandomValues when crypto.randomUUID is unavailable', () => {
    const getRandomValues = globalThis.crypto.getRandomValues.bind(globalThis.crypto)
    vi.stubGlobal('crypto', { getRandomValues })
    const ids = new Set(Array.from({ length: 10 }, () => createUuid()))
    expect(ids.size).toBe(10)
    for (const id of ids) {
      expect(id).toMatch(UUID_V4_PATTERN)
    }
  })
})

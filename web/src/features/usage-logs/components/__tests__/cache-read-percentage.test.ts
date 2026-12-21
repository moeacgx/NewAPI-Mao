import { describe, expect, it } from 'vitest'

import {
  getCacheReadPercentage,
  getUsageLogCacheReadPercentage,
} from '../../lib/format'

describe('cache read percentage', () => {
  it('calculates cache reads as a share of total prompt tokens', () => {
    expect(getCacheReadPercentage(27_200, 27_008)).toBeCloseTo(99.2941)
  })

  it('keeps an explicitly recorded zero cache read as 0 percent', () => {
    expect(getCacheReadPercentage(100, 0)).toBe(0)
  })

  it.each([
    ['ordinary total input', 1000, { cache_tokens: 250 }, 25],
    [
      'separate input with aggregate write',
      600,
      { usage_semantic: 'anthropic', cache_tokens: 250, cache_write_tokens: 150 },
      25,
    ],
    [
      'separate input with matching explicit total',
      600,
      {
        usage_semantic: 'anthropic',
        input_tokens_total: 1000,
        cache_tokens: 250,
        cache_write_tokens: 150,
      },
      25,
    ],
    [
      'separate input with split write',
      600,
      {
        usage_semantic: 'anthropic',
        cache_tokens: 250,
        cache_creation_tokens_5m: 100,
        cache_creation_tokens_1h: 50,
      },
      25,
    ],
    [
      'separate input with larger aggregate write',
      600,
      {
        usage_semantic: 'anthropic',
        cache_tokens: 250,
        cache_creation_tokens: 200,
        cache_creation_tokens_5m: 100,
        cache_creation_tokens_1h: 50,
      },
      250 / 1050 * 100,
    ],
    [
      'separate input with split writes larger than aggregate',
      600,
      {
        usage_semantic: 'anthropic',
        cache_tokens: 250,
        cache_creation_tokens: 100,
        cache_creation_tokens_5m: 100,
        cache_creation_tokens_1h: 50,
      },
      25,
    ],
    ['cache-only separate input', 0, { usage_semantic: 'anthropic', cache_tokens: 250 }, 100],
  ])('uses the recorded input semantics for %s', (_name, prompt, other, expected) => {
    expect(getUsageLogCacheReadPercentage(prompt, other)).toBe(expected)
  })

  it('returns unknown when cache read is missing from a separate usage record', () => {
    expect(
      getUsageLogCacheReadPercentage(600, { usage_semantic: 'anthropic' })
    ).toBeNull()
  })

  it('keeps a recorded zero read as zero in the shared log calculation', () => {
    expect(
      getUsageLogCacheReadPercentage(1000, { cache_tokens: 0 })
    ).toBe(0)
  })

  it('returns unknown when explicit total conflicts with separate counters', () => {
    expect(
      getUsageLogCacheReadPercentage(600, {
        usage_semantic: 'anthropic',
        input_tokens_total: 1001,
        cache_tokens: 250,
        cache_write_tokens: 150,
      })
    ).toBeNull()
  })

  it.each([
    ['zero prompt tokens', 0, 10],
    ['missing cache data', 100, undefined],
    ['non-finite cache data', 100, Number.POSITIVE_INFINITY],
    ['cache reads exceeding prompt tokens', 100, 101],
  ])('returns unknown for %s', (_caseName, promptTokens, cacheTokens) => {
    expect(getCacheReadPercentage(promptTokens, cacheTokens)).toBeNull()
  })
})

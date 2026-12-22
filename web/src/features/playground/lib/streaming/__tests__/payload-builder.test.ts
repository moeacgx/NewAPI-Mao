/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { describe, expect, test } from 'vitest'

import { DEFAULT_CONFIG, DEFAULT_PARAMETER_ENABLED } from '../../../constants'
import { buildChatCompletionPayload } from '../payload-builder'

describe('playground default parameters', () => {
  test('omits every optional parameter from the default payload', () => {
    expect(DEFAULT_PARAMETER_ENABLED).toEqual({
      temperature: false,
      top_p: false,
      max_tokens: false,
      frequency_penalty: false,
      presence_penalty: false,
      seed: false,
    })

    const payload = buildChatCompletionPayload(
      [],
      { ...DEFAULT_CONFIG, model: 'claude-sonnet-5-6' },
      DEFAULT_PARAMETER_ENABLED
    )

    expect(payload).toEqual({
      model: 'claude-sonnet-5-6',
      group: DEFAULT_CONFIG.group,
      messages: [],
      stream: true,
    })
  })

  test('sends an optional parameter only after the user enables it', () => {
    const payload = buildChatCompletionPayload(
      [],
      { ...DEFAULT_CONFIG, model: 'claude-sonnet-5-6' },
      { ...DEFAULT_PARAMETER_ENABLED, top_p: true }
    )

    expect(payload.top_p).toBe(DEFAULT_CONFIG.top_p)
    expect(payload).not.toHaveProperty('temperature')
  })
})

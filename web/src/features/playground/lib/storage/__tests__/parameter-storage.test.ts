/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { beforeEach, describe, expect, test } from 'vitest'

import { loadParameterEnabled, saveParameterEnabled } from '../storage'

describe('playground parameter storage', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  test('ignores parameters enabled by the legacy storage key', () => {
    localStorage.setItem(
      'playground_parameter_enabled',
      JSON.stringify({
        version: 1,
        data: {
          temperature: true,
          top_p: true,
          frequency_penalty: true,
          presence_penalty: true,
        },
      })
    )

    expect(loadParameterEnabled()).toEqual({})
    expect(localStorage.getItem('playground_parameter_enabled')).toBeNull()
  })

  test('restores parameters the user enabled under the current key', () => {
    saveParameterEnabled({ top_p: true })

    expect(loadParameterEnabled()).toEqual({ top_p: true })
  })
})

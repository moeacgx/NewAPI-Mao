/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/

export interface NotificationBot {
  id: number
  name: string
  username?: string
  enabled: boolean
  token_configured: boolean
  last_test_at?: number
  last_test_error?: string
  created_at?: number
  updated_at?: number
}

export interface NotificationTarget {
  id?: number
  chat_id: string
  message_thread_id?: number
  mention_user_id?: string
  mention_name?: string
  enabled?: boolean
}

export interface NotificationTaskFilterConfig {
  status_codes?: string
  error_keywords?: string[]
  prefix_dedup_seconds?: number
}

export interface NotificationTask {
  revision?: number
  id: number
  name: string
  event_type: string
  event_name?: string
  bot_id: number
  bot_name?: string
  filter_config?: NotificationTaskFilterConfig
  events?: NotificationTaskEvent[]
  targets: NotificationTarget[]
  template: string
  enabled: boolean
  last_triggered_at?: number
  created_at?: number
  updated_at?: number
}

export interface NotificationTaskEvent {
  event_type: string
  event_name?: string
  template: string
  filter_config?: NotificationTaskFilterConfig
  alert_config?: NotificationSpeedAlertConfig
}

export interface NotificationSpeedAlertConfig {
  output_speed_below: number
  ttft_above_seconds: number
  window_minutes: number
  sustain_minutes: number
  minimum_samples: number
  cooldown_minutes: number
}

export interface NotificationEventType {
  value: string
  label: string
  description?: string
  variables?: string[]
  default_template?: string
}

export type NotificationDeliveryStatus = 'success' | 'dead' | 'canceled'

export interface NotificationDelivery {
  id: number
  task_id: number
  task_name?: string
  event_type: string
  source_id?: string
  chat_id?: string
  status: NotificationDeliveryStatus
  last_error?: string
  sent_at?: number
  created_at: number
}

export interface NotificationBotInput {
  name: string
  token?: string
  enabled: boolean
}

export interface NotificationTaskInput {
  revision?: number
  name: string
  event_type: string
  bot_id: number
  targets: NotificationTarget[]
  template: string
  enabled: boolean
  filter_config?: NotificationTaskFilterConfig
  events?: NotificationTaskEvent[]
}

export interface NotificationApiResponse<T = unknown> {
  success?: boolean
  message?: string
  data?: T
}

export interface NotificationPreviewInput {
  event_type: string
  template: string
  target: Pick<NotificationTarget, 'mention_user_id' | 'mention_name'>
}

export interface NotificationPreview {
  html: string
  text_length: number
}

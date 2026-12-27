/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.
*/
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  BellRing,
  Bot,
  CheckCircle2,
  Clock3,
  Loader2,
  Pencil,
  Plus,
  PowerOff,
  RefreshCw,
  Send,
  XCircle,
} from 'lucide-react'
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { api } from '@/lib/api'
import { SectionPageLayout } from '@/components/layout'
import { TagInput } from '@/components/tag-input'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from '@/components/ui/card'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Sheet,
  SheetClose,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Textarea } from '@/components/ui/textarea'
import { formatTimestampToDate } from '@/lib/format'

import {
  createNotificationBot,
  createNotificationTask,
  deleteNotificationBot,
  deleteNotificationTask,
  getNotificationBots,
  getNotificationDeliveries,
  getNotificationEventTypes,
  getNotificationTasks,
  testNotificationBot,
  updateNotificationBot,
  updateNotificationTask,
} from './api'
import {
  applyInsufficientBalanceDedupPreset,
  CHANNEL_DISABLED_EVENT,
  normalizeTaskFilterConfig,
} from './filter-config'
import { useBackupVariables } from '../../../shared/database-management/notification'
import { TelegramTemplateEditor } from './telegram-template-editor'
import type {
  NotificationBot,
  NotificationBotInput,
  NotificationDelivery,
  NotificationEventType,
  NotificationTarget,
  NotificationTask,
  NotificationTaskEvent,
  NotificationTaskInput,
  NotificationSpeedAlertConfig,
} from './types'

const FALLBACK_EVENT: NotificationEventType = {
  value: 'invoice_pending',
  label: 'New pending invoice order',
  description: 'Triggered when a new invoice request is ready to issue.',
  variables: [
    'mention',
    'invoice_id',
    'source_type',
    'source_id',
    'user_id',
    'title',
    'total_amount',
    'create_time',
  ],
  default_template:
    '{{mention}} 来新的发票订单啦~\n订单：{{invoice_id}}\n金额：{{total_amount}}',
}

function isSpeedEvent(type: string) {
 return type === 'channel_speed_low' || type === 'channel_ttft_slow'
}
function numericDraft(raw: string) {
 return String(raw).trim() ? Number(raw) : Number.NaN
}
function validAlert(value: NotificationSpeedAlertConfig) {
 return [value.output_speed_below,value.ttft_above_seconds].every(n=>Number.isFinite(n)&&n>=0) &&
 [value.window_minutes,value.sustain_minutes,value.minimum_samples,value.cooldown_minutes].every(n=>Number.isInteger(n)&&n>0) && value.window_minutes<=1440 && value.sustain_minutes<=10080 && value.minimum_samples<=100000 && value.cooldown_minutes<=10080
}
const DEFAULT_SPEED_ALERT: NotificationSpeedAlertConfig = {
  output_speed_below: 10,
  ttft_above_seconds: 2,
  window_minutes: 5,
  sustain_minutes: 10,
  minimum_samples: 5,
  cooldown_minutes: 30,
}

function taskEventsFromTask(task: NotificationTask): NotificationTaskEvent[] {
  if (task.events?.length) return task.events.map((event) => ({ ...event }))
  return [{
    event_type: task.event_type,
    template: task.template,
    filter_config: task.filter_config,
  }]
}

const EVENT_LABEL_KEYS: Record<string, string> = {
  [FALLBACK_EVENT.value]: FALLBACK_EVENT.label,
  channel_disabled: 'Channel disabled',
  channel_enabled: 'Channel enabled',
  ticket_user_message: 'Ticket created or user replied',
  channel_speed_low: 'Sustained output speed below threshold',
  channel_ttft_slow: 'Sustained first-token wait above threshold',
  channel_speed_recovered: 'Channel speed recovered',
  '通知事件': 'Notification event',
  '输出速度低于 · token/s': 'Output speed below · token/s',
  '首字等待高于 · 秒': 'First-token wait above · seconds',
  '持续时间 · 分钟': 'Sustain duration · minutes',
  '重复通知冷却 · 分钟': 'Repeat notification cooldown · minutes',
}

const EVENT_DESCRIPTION_KEYS: Record<string, string> = {
  [FALLBACK_EVENT.value]: FALLBACK_EVENT.description ?? '',
  channel_disabled: 'Triggered after a channel is automatically disabled.',
  channel_enabled:
    'Triggered after an automatically disabled channel recovers.',
  ticket_user_message:
    'Triggered when a user creates a support ticket or adds a reply.',
  channel_speed_low: 'Triggered when output generation speed stays below its rule threshold.',
  channel_ttft_slow: 'Triggered when real streaming first-token wait stays above its rule threshold.',
  channel_speed_recovered: 'Optional one-time notification when a monitored alert recovers.',
  '一个规则可订阅多个事件。新增事件不会自动加入现有规则。': 'One rule can subscribe to multiple events. Newly added events are not selected automatically for existing rules.',
}

const TICKET_VARIABLE_DESCRIPTION_KEYS: Record<string, string> = {
  ticket_id: 'Ticket ID',
  title: 'Ticket title',
  user_id: 'Ticket requester user ID',
  category: 'Ticket category code',
  priority: 'Ticket priority code',
  status: 'Ticket status code',
  actor_id: 'User ID that performed the ticket action',
  actor_role: 'Ticket actor role (user, admin or system)',
  create_time: 'Ticket event creation time',
  action: 'Ticket action code (created or replied)',
  action_label: 'Ticket action label (new ticket or user reply)',
  content: 'Current user message excerpt',
}

const TICKET_VARIABLE_EXAMPLE_KEYS: Record<string, string> = {
  title: 'Technical support',
  content: 'I need help with this request.',
}

const VARIABLE_DESCRIPTION_KEYS: Record<string, string> = {
  mention: 'Configured Telegram mention for the recipient',
  invoice_id: 'Invoice order ID',
  source_type: 'Invoice source type',
  source_id: 'Invoice source ID',
  user_id: 'User ID that created the invoice request',
  title: 'Invoice title',
  total_amount: 'Invoice amount',
  create_time: 'Invoice creation time',
  channel_name: 'Channel display name',
  channel_id: 'Channel ID',
  status_code: 'Upstream HTTP status code',
  error_code: 'Upstream error code',
  error_message: 'Upstream error message',
  reason: 'Reason for disabling the channel',
  module_id: 'Extension module ID',
  event_type: 'Notification event type',
  event_key: 'Event idempotency key',
}

const VARIABLE_EXAMPLES: Record<string, string> = {
  mention: '<a href="tg://user?id=123">Ops</a>',
  invoice_id: 'INV-123',
  source_type: 'topup',
  source_id: 'order-123',
  user_id: '123',
  title: 'Monthly invoice',
  total_amount: '99.00',
  create_time: '2026-08-21 12:34:56',
  channel_name: 'OpenAI primary',
  channel_id: '123',
  status_code: '403',
  error_code: 'bad_response_status_code',
  error_message: 'Insufficient account balance',
  reason: 'status_code=403, Insufficient account balance',
  module_id: 'channel-quality',
  event_type: 'extension.channel-quality.alert',
  event_key: 'event-123',
  ticket_id: '123',
  category: 'technical',
  priority: 'normal',
  status: 'open',
  actor_id: '123',
  actor_role: 'user',
  action: 'replied',
  action_label: '用户追加回复',
}

const DEFAULT_VARIABLE_DESCRIPTION = 'Custom event payload value'

const EMPTY_BOT_FORM: NotificationBotInput = {
  name: '',
  token: '',
  enabled: true,
}

type TargetDraft = Omit<NotificationTarget, 'message_thread_id'> & {
  topicId: string
}
type TaskDraft = Omit<NotificationTaskInput, 'targets'> & {
  targets: TargetDraft[]
}

const EMPTY_TARGET: TargetDraft = {
  chat_id: '',
  topicId: '',
  mention_user_id: '',
  mention_name: '',
}
const NOTIFICATION_LOADING_PLACEHOLDERS = [
  'notification-loading-1',
  'notification-loading-2',
  'notification-loading-3',
]

function formatTime(value?: number) {
  return value ? formatTimestampToDate(value) : '-'
}

function getEventLabel(
  event: NotificationEventType,
  t: (key: string) => string
) {
  return t(EVENT_LABEL_KEYS[event.value] ?? event.label)
}

function getEventDescription(
  event: NotificationEventType,
  t: (key: string) => string
) {
  const key = EVENT_DESCRIPTION_KEYS[event.value] ?? event.description
  return key ? t(key) : ''
}

function LoadingList() {
  return (
    <div className='space-y-3'>
      {NOTIFICATION_LOADING_PLACEHOLDERS.map((placeholder) => (
        <Skeleton key={placeholder} className='h-28 w-full' />
      ))}
    </div>
  )
}

function EmptyState(props: { icon: ReactNode; title: string; text: string }) {
  return (
    <Card>
      <CardContent className='flex min-h-56 flex-col items-center justify-center text-center'>
        {props.icon}
        <p className='mt-3 text-sm font-medium'>{props.title}</p>
        <p className='text-muted-foreground mt-1 max-w-md text-xs'>
          {props.text}
        </p>
      </CardContent>
    </Card>
  )
}

function ErrorState(props: { message: string; onRetry: () => void }) {
  const { t } = useTranslation()
  return (
    <Alert variant='destructive'>
      <XCircle className='h-4 w-4' />
      <AlertDescription className='flex items-center justify-between gap-3'>
        <span>{props.message}</span>
        <Button variant='outline' size='sm' onClick={props.onRetry}>
          <RefreshCw className='mr-2 h-4 w-4' />
          {t('Retry')}
        </Button>
      </AlertDescription>
    </Alert>
  )
}

function BotSheet(props: {
  open: boolean
  bot: NotificationBot | null
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (input: NotificationBotInput) => void
}) {
  const { t } = useTranslation()
  const [form, setForm] = useState<NotificationBotInput>(() =>
    props.bot
      ? { name: props.bot.name, token: '', enabled: props.bot.enabled }
      : EMPTY_BOT_FORM
  )

  const submit = () => {
    if (!form.name.trim()) {
      toast.error(t('Please enter a bot name'))
      return
    }
    if (!props.bot && !form.token?.trim()) {
      toast.error(t('Please enter a bot token'))
      return
    }
    props.onSave({
      name: form.name.trim(),
      enabled: form.enabled,
      ...(form.token?.trim() ? { token: form.token.trim() } : {}),
    })
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent className='flex w-full flex-col sm:max-w-lg'>
        <SheetHeader>
          <SheetTitle>
            {props.bot ? t('Edit Telegram Bot') : t('Add Telegram Bot')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'Bot tokens are stored only on the server and never displayed after saving.'
            )}
          </SheetDescription>
        </SheetHeader>
        <div className='flex-1 space-y-5 overflow-y-auto px-4 py-2'>
          <div className='grid gap-2'>
            <Label htmlFor='notification-bot-name'>{t('Bot name')}</Label>
            <Input
              id='notification-bot-name'
              value={form.name}
              onChange={(event) =>
                setForm((current) => ({ ...current, name: event.target.value }))
              }
              placeholder={t('Invoice notification bot')}
            />
          </div>
          <div className='grid gap-2'>
            <Label htmlFor='notification-bot-token'>{t('Bot token')}</Label>
            <Input
              id='notification-bot-token'
              type='password'
              autoComplete='new-password'
              value={form.token ?? ''}
              onChange={(event) =>
                setForm((current) => ({
                  ...current,
                  token: event.target.value,
                }))
              }
              placeholder={
                props.bot
                  ? t('Leave blank to keep the existing token')
                  : t('Enter the token issued by BotFather')
              }
            />
          </div>
          <div className='flex items-center justify-between gap-4 rounded-md border p-3'>
            <div>
              <Label htmlFor='notification-bot-enabled'>{t('Enabled')}</Label>
              <p className='text-muted-foreground text-xs'>
                {t('Disabled bots cannot deliver notification tasks.')}
              </p>
            </div>
            <Switch
              id='notification-bot-enabled'
              checked={form.enabled}
              onCheckedChange={(enabled) =>
                setForm((current) => ({ ...current, enabled }))
              }
            />
          </div>
        </div>
        <SheetFooter>
          <SheetClose render={<Button variant='outline' />}>
            {t('Cancel')}
          </SheetClose>
          <Button onClick={submit} disabled={props.saving}>
            {props.saving && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            {t('Save')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function validTopicId(value: string) {
  const id = value.trim()
  return (
    !id || (/^[0-9]+$/.test(id) && Number(id) > 0 && Number(id) <= 2147483647)
  )
}

function TopicIdInput(props: {
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation()
  const id = useId()
  const invalid = !validTopicId(props.value)
  return (
    <div className='grid gap-2 sm:col-span-2'>
      <Label htmlFor={id}>{t('Topic ID (optional)')}</Label>
      <Input
        id={id}
        inputMode='numeric'
        value={props.value}
        onChange={(event) => props.onChange(event.target.value)}
        aria-invalid={invalid}
        aria-describedby={`${id}-hint`}
      />
      <p
        id={`${id}-hint`}
        className={invalid ? 'text-destructive text-xs' : 'text-muted-foreground text-xs'}
      >
        {invalid
          ? t('Enter a valid positive integer for the topic ID.')
          : t('Leave blank to send to the default chat.')}
      </p>
    </div>
  )
}

function TargetEditor(props: {
  targets: TargetDraft[]
  onChange: (targets: TargetDraft[]) => void
}) {
  const { t } = useTranslation()
  const chatIds = props.targets.map((target) => target.chat_id).filter(Boolean)

  const updateChatIds = (ids: string[]) => {
    props.onChange(
      ids.map(
        (chatId) =>
          props.targets.find((target) => target.chat_id === chatId) ?? {
            ...EMPTY_TARGET,
            chat_id: chatId,
          }
      )
    )
  }

  const updateTarget = (
    chatId: string,
    field: 'topicId' | 'mention_user_id' | 'mention_name',
    value: string
  ) => {
    props.onChange(
      props.targets.map((target) =>
        target.chat_id === chatId ? { ...target, [field]: value } : target
      )
    )
  }

  return (
    <div className='grid gap-3'>
      <div className='grid gap-2'>
        <Label>{t('Recipient Chat IDs')}</Label>
        <TagInput
          value={chatIds}
          onChange={updateChatIds}
          placeholder={t('Enter a Chat ID and press Enter')}
        />
        <p className='text-muted-foreground text-xs'>
          {t(
            'Personal chats require the user to start the bot first. Group and channel IDs may be negative.'
          )}
        </p>
      </div>
      {props.targets.map((target) => (
        <div
          key={target.chat_id}
          className='grid gap-3 rounded-md border p-3 sm:grid-cols-2'
        >
          <div className='sm:col-span-2'>
            <Badge variant='outline'>{target.chat_id}</Badge>
          </div>
          <TopicIdInput
            value={target.topicId}
            onChange={(value) => updateTarget(target.chat_id, 'topicId', value)}
          />
          <div className='grid gap-2'>
            <Label>{t('Mention user ID')}</Label>
            <Input
              value={target.mention_user_id ?? ''}
              onChange={(event) =>
                updateTarget(
                  target.chat_id,
                  'mention_user_id',
                  event.target.value
                )
              }
              placeholder={t('Optional Telegram user ID')}
            />
          </div>
          <div className='grid gap-2'>
            <Label>{t('Mention name')}</Label>
            <Input
              value={target.mention_name ?? ''}
              onChange={(event) =>
                updateTarget(target.chat_id, 'mention_name', event.target.value)
              }
              placeholder={t('Optional display name')}
            />
          </div>
        </div>
      ))}
    </div>
  )
}

function TaskSheet(props: {
  open: boolean
  task: NotificationTask | null
  bots: NotificationBot[]
  events: NotificationEventType[]
  saving: boolean
  onOpenChange: (open: boolean) => void
  onSave: (input: NotificationTaskInput) => void
}) {
  const { t } = useTranslation()
  const [defaults,setDefaults]=useState<NotificationSpeedAlertConfig | null>(null)
  const [bucket,setBucket]=useState(0)
  useEffect(()=>{
    let live=true

    setDefaults(null)
    void api.get('/api/channel-analytics/speed-monitor/config').then(res=>{
      const c=res.data?.data
      if(!live||!c)return
      setBucket(c.bucket_seconds)
      setDefaults({output_speed_below:c.alert_output_speed_below,ttft_above_seconds:c.alert_ttft_above_seconds,window_minutes:c.alert_window_minutes,sustain_minutes:c.alert_sustain_minutes,minimum_samples:c.alert_minimum_samples,cooldown_minutes:c.alert_cooldown_minutes})
    }).catch(()=>{if(live)toast.error(t('Unable to load speed monitor settings'))})
    return ()=>{live=false}
  },[t])
  const eventOptions = useMemo(
    () => (props.events.length > 0 ? props.events : [FALLBACK_EVENT]),
    [props.events]
  )
  const [form, setForm] = useState<TaskDraft>(() => {

    return props.task
      ? {
          name: props.task.name,
          event_type: props.task.event_type,
          events: taskEventsFromTask(props.task),
          bot_id: props.task.bot_id,
          targets: (props.task.targets ?? []).map(
            ({ message_thread_id, ...target }) => ({
              ...target,
              topicId: String(message_thread_id ?? ''),
            })
          ),
          template: props.task.template,
          enabled: props.task.enabled,
          filter_config: props.task.filter_config,
        }
      : {
          name: '',
          event_type: '',
          events: [],
          bot_id: props.bots[0]?.id ?? 0,
          targets: [],
          template: '',
          enabled: true,
        }
  })

  const selectedEvent = eventOptions.find((event) => event.value === form.event_type) ?? FALLBACK_EVENT
  const backupVariables = useBackupVariables(selectedEvent.value)
  const selectedEvents = form.events ?? []
  const selectedChannelDisabled = selectedEvents.find((event) => event.event_type === CHANNEL_DISABLED_EVENT)

  const updateTaskEvent = (eventType: string, update: Partial<NotificationTaskEvent>) => {
    setForm((current) => {
      const events = current.events ?? []
      const nextEvents = events.map((event) => event.event_type === eventType ? { ...event, ...update } : event)
      const primary = nextEvents.find((event) => event.event_type === current.event_type) ?? nextEvents[0]
      return { ...current, events: nextEvents, event_type: primary.event_type, template: primary.template, filter_config: primary.filter_config }
    })
  }

  const toggleTaskEvent = (eventType: string, checked: boolean) => {
    setForm((current) => {
      const events = current.events ?? []
      let nextEvents = events
      if (checked && !events.some((event) => event.event_type === eventType)) {
        const definition = eventOptions.find((event) => event.value === eventType)
        nextEvents = [...events, { event_type: eventType, template: definition?.default_template ?? '', ...(eventType === 'channel_speed_low' || eventType === 'channel_ttft_slow' ? { alert_config: defaults ?? undefined } : {}) }]
      }
      if (!checked) nextEvents = events.filter((event) => event.event_type !== eventType)
      if (!nextEvents.length) return { ...current, events: [], event_type: '', template: '', filter_config: undefined }
      const primary = nextEvents.find((event) => event.event_type === current.event_type) ?? nextEvents[0]
      return { ...current, events: nextEvents, event_type: primary.event_type, template: primary.template, filter_config: primary.filter_config }
    })
  }
  const insertTemplateVariable = (variable: string) => {
    const token = `{{${variable}}}`
    const textarea = document.querySelector<HTMLTextAreaElement>(
      '#notification-template'
    )
    const currentTemplate = selectedEvents.find((event) => event.event_type === form.event_type)?.template ?? form.template
    const start = textarea?.selectionStart ?? currentTemplate.length
    const end = textarea?.selectionEnd ?? start
    const nextCaret = start + token.length

    setForm((current) => {
        const safeStart = Math.min(start, currentTemplate.length)
      const safeEnd = Math.min(
          Math.max(end, safeStart),
          currentTemplate.length
        )
      const template = currentTemplate.slice(0, safeStart) + token + currentTemplate.slice(safeEnd)
      const events = (current.events ?? []).map((event) => event.event_type === current.event_type ? { ...event, template } : event)
      return { ...current, events, template }
    })

    requestAnimationFrame(() => {
      const nextTextarea = document.querySelector<HTMLTextAreaElement>(
        '#notification-template'
      )
      if (!nextTextarea) return
      nextTextarea.focus()
      nextTextarea.setSelectionRange(nextCaret, nextCaret)
    })
  }

  const submit = () => {
    if (!form.name.trim() || !form.event_type || !form.bot_id) {
      toast.error(t('Please complete the required task fields'))
      return
    }
    if (
      form.targets.length === 0 ||
      form.targets.some((target) => !target.chat_id.trim())
    ) {
      toast.error(t('Please add at least one recipient Chat ID'))
      return
    }
    if (form.targets.some((target) => !validTopicId(target.topicId))) {
      toast.error(t('Enter a valid positive integer for the topic ID.'))
      return
    }
    if (selectedEvents.some(e=>isSpeedEvent(e.event_type)&&(!bucket||!defaults||((e.alert_config??defaults).window_minutes*60)%bucket!==0))) {
      toast.error(t('Window must be a multiple of {{seconds}} seconds',{seconds:bucket}))
      return
    }
    if (!selectedEvents.length || selectedEvents.some(event=>isSpeedEvent(event.event_type)&&!validAlert(event.alert_config ?? defaults ?? DEFAULT_SPEED_ALERT))) {
      toast.error(t('Please complete the required task fields'))
      return
    }
    if (selectedEvents.some((event) => !event.template.trim())) {
      toast.error(t('Please enter a notification template'))
      return
    }
    const events = selectedEvents.map((event) => ({
      ...event,
      alert_config: isSpeedEvent(event.event_type) ? event.alert_config ?? defaults ?? undefined : undefined,
      template: event.template.trim(),
      ...(event.event_type === CHANNEL_DISABLED_EVENT ? { filter_config: normalizeTaskFilterConfig(event.filter_config) } : { filter_config: undefined }),
    }))
    if (events.some((event) => !event.template)) {
      toast.error(t('Please enter a message template for each selected event'))
      return
    }
    props.onSave({
      ...form,
      revision: props.task?.revision,
      events,
      event_type: events[0].event_type,
      template: events[0].template,
      filter_config: events[0].filter_config,
      name: form.name.trim(),
      targets: form.targets.map((target) => ({
        ...(target.id ? { id: target.id } : {}),
        chat_id: target.chat_id.trim(),
        ...(target.topicId.trim()
          ? { message_thread_id: Number(target.topicId) }
          : {}),
        ...(target.mention_user_id?.trim()
          ? { mention_user_id: target.mention_user_id.trim() }
          : {}),
        ...(target.mention_name?.trim()
          ? { mention_name: target.mention_name.trim() }
          : {}),
        enabled: target.enabled !== false,
      })),
    })
  }

  return (
    <Sheet open={props.open} onOpenChange={props.onOpenChange}>
      <SheetContent className='flex w-full flex-col sm:max-w-4xl'>
        <SheetHeader>
          <SheetTitle>
            {props.task
              ? t('Edit notification task')
              : t('Create notification task')}
          </SheetTitle>
          <SheetDescription>
            {t(
              'Choose an event, Telegram Bot, recipients, and a custom message template.'
            )}
          </SheetDescription>
        </SheetHeader>
        <div className='flex-1 space-y-5 overflow-y-auto px-4 py-2'>
          <div className='grid gap-4 sm:grid-cols-2'>
            <div className='grid gap-2'>
              <Label htmlFor='notification-task-name'>{t('Task name')}</Label>
              <Input
                id='notification-task-name'
                value={form.name}
                onChange={(event) =>
                  setForm((current) => ({
                    ...current,
                    name: event.target.value,
                  }))
                }
                placeholder={t('Pending invoice reminder')}
              />
            </div>
            <div className='grid gap-2'>
              <Label>{t('Telegram Bot')}</Label>
              <Select
                items={props.bots.map((bot) => ({
                  value: String(bot.id),
                  label: bot.name,
                }))}
                value={form.bot_id ? String(form.bot_id) : null}
                onValueChange={(value) =>
                  setForm((current) => ({
                    ...current,
                    bot_id: Number(value ?? 0),
                  }))
                }
              >
                <SelectTrigger className='h-9 w-full'>
                  <SelectValue placeholder={t('Select a bot')} />
                </SelectTrigger>
                <SelectContent alignItemWithTrigger={false}>
                  <SelectGroup>
                    {props.bots.map((bot) => (
                      <SelectItem key={bot.id} value={String(bot.id)}>
                        {bot.name}
                      </SelectItem>
                    ))}
                  </SelectGroup>
                </SelectContent>
              </Select>
            </div>
          </div>
          <section className='rounded-xl border bg-muted/10 p-3'>
            <div className='mb-3'><Label>{t('Events for this rule')}</Label><p className='text-muted-foreground mt-1 text-xs'>{t('Choose multiple events. Newly added events are not selected automatically for existing rules.')}</p></div>
            <div className='grid gap-2 sm:grid-cols-2'>
              {eventOptions.map((event) => <label key={event.value} className='flex min-h-10 cursor-pointer items-start gap-2 rounded-lg border bg-background p-2 text-sm'>
                <Checkbox disabled={isSpeedEvent(event.value) && !defaults && !selectedEvents.some(item=>item.event_type===event.value)} checked={selectedEvents.some((item) => item.event_type === event.value)} onCheckedChange={(checked) => toggleTaskEvent(event.value, checked === true)} aria-label={getEventLabel(event, t)} />
                <span>{getEventLabel(event, t)}{getEventDescription(event, t) ? <span className='text-muted-foreground mt-1 block text-xs'>{getEventDescription(event, t)}</span> : null}</span>
              </label>)}
            </div>
          </section>
          {selectedChannelDisabled && (
            <div className='bg-muted/20 mt-3 space-y-3 rounded-md border p-3'>
              <div className='flex flex-wrap items-start justify-between gap-2'>
                      <div className='grid gap-1'>
                  <span className='text-sm font-medium'>{t('Filters')}</span>
                  <p className='text-muted-foreground text-xs'>
                    {t(
                      'Fills insufficient-balance keywords and a 5-minute prefix window.'
                    )}
                  </p>
                </div>
                <Button
                  type='button'
                  variant='outline'
                  size='sm'
                  onClick={() =>
                    setForm((current) => ({
                      ...current,
                      name:
                        current.name.trim() ||
                        t('Insufficient-balance dedup notification'),
                       events: current.events?.map((event) => event.event_type === CHANNEL_DISABLED_EVENT ? { ...event, filter_config: applyInsufficientBalanceDedupPreset(event.filter_config) } : event),
                    }))
                  }
                >
                  {t('Apply insufficient-balance dedup preset')}
                </Button>
              </div>
              <div className='grid gap-2'>
                <Label htmlFor='notification-status-codes'>
                  {t('Status code filter')}
                </Label>
                <Input
                  id='notification-status-codes'
                  value={selectedChannelDisabled.filter_config?.status_codes ?? ''}
                  onChange={(event) =>
                    updateTaskEvent(CHANNEL_DISABLED_EVENT, { filter_config: { ...selectedChannelDisabled.filter_config, status_codes: event.target.value } })
                  }
                  placeholder='403,408,500-599'
                />
                <p className='text-muted-foreground text-xs'>
                  {t('Leave empty to receive all channel disable events.')}
                </p>
              </div>
              <div className='grid gap-2'>
                <Label htmlFor='notification-error-keywords'>
                  {t('Error keyword filter')}
                </Label>
                <Textarea
                  id='notification-error-keywords'
                  className='min-h-20'
                  value={(selectedChannelDisabled.filter_config?.error_keywords ?? []).join('\n')}
                  onChange={(event) =>
                    updateTaskEvent(CHANNEL_DISABLED_EVENT, { filter_config: { ...selectedChannelDisabled.filter_config, error_keywords: event.target.value.split('\n') } })
                  }
                  placeholder={t('One keyword per line')}
                />
                <p className='text-muted-foreground text-xs'>
                  {t('Matches any keyword in the upstream error message.')}
                </p>
              </div>
              <div className='grid gap-2'>
                <Label htmlFor='notification-prefix-dedup-seconds'>
                  {t('Channel name prefix dedup window (seconds)')}
                </Label>
                <Input
                  id='notification-prefix-dedup-seconds'
                  type='number'
                  min={0}
                  max={86400}
                  value={
                    Number.isFinite(selectedChannelDisabled.filter_config?.prefix_dedup_seconds) &&
                    (selectedChannelDisabled.filter_config?.prefix_dedup_seconds ?? 0) > 0
                      ? selectedChannelDisabled.filter_config?.prefix_dedup_seconds
                      : ''
                  }
                  onChange={(event) =>
                    updateTaskEvent(CHANNEL_DISABLED_EVENT, { filter_config: { ...selectedChannelDisabled.filter_config, prefix_dedup_seconds: event.target.value.trim() === '' ? undefined : Number(event.target.value) } })
                  }
                  placeholder='300'
                />
                <p className='text-muted-foreground text-xs'>
                  {t(
                    'Same provider prefix only notifies once within this window. Parsed as the text before the first / in the channel name. Leave empty to disable.'
                  )}
                </p>
              </div>
            </div>
          )}
          <TargetEditor
            targets={form.targets}
            onChange={(targets) =>
              setForm((current) => ({ ...current, targets }))
            }
          />
          <div className='grid min-w-0 gap-2'>
            {selectedEvents.map((event) => {
              const definition = eventOptions.find(option=>option.value===event.event_type)
              if (!definition) return <Button key={event.event_type} onClick={()=>toggleTaskEvent(event.event_type,false)}>{t('Remove')} · {event.event_name || event.event_type}</Button>
              const alert = event.alert_config ?? defaults ?? DEFAULT_SPEED_ALERT
              return (
                <section key={event.event_type} className='bg-background grid gap-3 rounded-xl border p-3'>
                  <div className='flex flex-wrap items-start justify-between gap-2'>
                    <div>
                      <h3 className='text-sm font-semibold'>{getEventLabel(definition, t)}</h3>
                      <p className='text-muted-foreground mt-1 text-xs'>{getEventDescription(definition, t)}</p>
                    </div>
                    <Badge variant='outline'>{event.event_type === 'channel_speed_low' || event.event_type === 'channel_ttft_slow' || event.event_type === 'channel_speed_recovered' ? t('New event') : t('Event template')}</Badge>
                  </div>
                  {event.event_type === 'channel_speed_low' || event.event_type === 'channel_ttft_slow' ? (
                    <div className='bg-muted/20 grid gap-2 rounded-lg border p-3 sm:grid-cols-3'>
                      {event.event_type === 'channel_speed_low' ? (
                        <label className='grid gap-1 text-xs'><span>{t('Output speed below · token/s')}</span><Input type='number' min='0' step='any' value={Number.isFinite(alert.output_speed_below) ? alert.output_speed_below : ''} onChange={(input) => updateTaskEvent(event.event_type, { alert_config: { ...alert, output_speed_below: numericDraft(input.target.value) } })} /></label>
                      ) : (
                        <label className='grid gap-1 text-xs'><span>{t('First-token wait above · seconds')}</span><Input type='number' min='0' step='any' value={Number.isFinite(alert.ttft_above_seconds) ? alert.ttft_above_seconds : ''} onChange={(input) => updateTaskEvent(event.event_type, { alert_config: { ...alert, ttft_above_seconds: numericDraft(input.target.value) } })} /></label>
                      )}
                      <label className='grid gap-1 text-xs'><span>{t('Mean window · minutes')}</span><Input type='number' min='1' value={Number.isFinite(alert.window_minutes) ? alert.window_minutes : ''} onChange={(input) => updateTaskEvent(event.event_type, { alert_config: { ...alert, window_minutes: numericDraft(input.target.value) } })} /></label>
                      <label className='grid gap-1 text-xs'><span>{t('Sustain duration · minutes')}</span><Input type='number' min='1' value={Number.isFinite(alert.sustain_minutes) ? alert.sustain_minutes : ''} onChange={(input) => updateTaskEvent(event.event_type, { alert_config: { ...alert, sustain_minutes: numericDraft(input.target.value) } })} /></label>
                      <label className='grid gap-1 text-xs'><span>{t('Minimum samples')}</span><Input type='number' min='1' value={Number.isFinite(alert.minimum_samples) ? alert.minimum_samples : ''} onChange={(input) => updateTaskEvent(event.event_type, { alert_config: { ...alert, minimum_samples: numericDraft(input.target.value) } })} /></label>
                      <label className='grid gap-1 text-xs'><span>{t('Repeat notification cooldown · minutes')}</span><Input type='number' min='1' value={Number.isFinite(alert.cooldown_minutes) ? alert.cooldown_minutes : ''} onChange={(input) => updateTaskEvent(event.event_type, { alert_config: { ...alert, cooldown_minutes: numericDraft(input.target.value) } })} /></label>
                    </div>
                  ) : null}
                  <TelegramTemplateEditor value={event.template} eventType={event.event_type} target={form.targets[0]} onChange={(template) => updateTaskEvent(event.event_type, { template })} />
                  {(definition.variables ?? []).length > 0 ? <div className='flex flex-wrap gap-1.5'>{definition.variables?.map((variable) => <code key={variable} className='bg-muted rounded px-1.5 py-1 font-mono text-xs'>{`{{${variable}}}`}</code>)}</div> : null}
                </section>
              )
            })}
            {selectedEvent.value === 'ticket_user_message' && (
              <p className='text-muted-foreground text-xs'>
                {t(
                  'Ticket notifications send an excerpt of the current user message to the recipients configured by Root. The escaped excerpt is limited to 2000 characters; longer messages include a truncation notice. View the full message in ticket details.'
                )}
              </p>
            )}
            {selectedEvents.length > 0 && (selectedEvent.variables ?? []).length > 0 && (
              <div className='grid gap-2'>
                <div className='flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1'>
                  <span className='text-sm font-medium'>
                    {t('Template variables:')}
                  </span>
                  <span className='text-muted-foreground text-xs'>
                    {t('Click a variable to insert it at the cursor.')}
                  </span>
                </div>
                <div className='flex flex-wrap gap-1.5'>
                  {(selectedEvent.variables ?? []).map((variable) => {
                    const token = `{{${variable}}}`
                    const insertLabel = t(
                      'Insert template variable {{variable}}',
                      { variable: token }
                    )
                    return (
                      <Button
                        key={variable}
                        type='button'
                        variant='secondary'
                        size='xs'
                        className='font-mono text-xs'
                        title={insertLabel}
                        aria-label={insertLabel}
                        onMouseDown={(event) => event.preventDefault()}
                        onClick={() => insertTemplateVariable(variable)}
                      >
                        {token}
                      </Button>
                    )
                  })}
                </div>
                <div className='bg-muted/20 grid gap-2 rounded-md border p-3'>
                  <span className='text-sm font-medium'>
                    {t('Variable values')}
                  </span>
                  <div className='grid gap-2 sm:grid-cols-2'>
                    {(selectedEvent.variables ?? []).map((variable) => (
                      <div
                        key={variable}
                        className='bg-background/60 min-w-0 rounded-md border px-2.5 py-2'
                      >
                        <code className='font-mono text-xs'>{`{{${variable}}}`}</code>
                        <p className='mt-1 text-xs'>
                          {backupVariables[variable]?.description ?? t(
                            (selectedEvent.value.startsWith('ticket_')
                              ? TICKET_VARIABLE_DESCRIPTION_KEYS[variable]
                              : undefined) ??
                              VARIABLE_DESCRIPTION_KEYS[variable] ??
                              DEFAULT_VARIABLE_DESCRIPTION
                          )}
                        </p>
                        <p className='text-muted-foreground mt-1 text-xs break-words'>
                          {t('Example: {{value}}', {
                            value: backupVariables[variable]?.example ?? (
                              selectedEvent.value.startsWith('ticket_') &&
                              TICKET_VARIABLE_EXAMPLE_KEYS[variable]
                                ? t(TICKET_VARIABLE_EXAMPLE_KEYS[variable])
                                : (VARIABLE_EXAMPLES[variable] ??
                                  t('A value from the event payload'))
                            ),
                          })}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
          <div className='flex items-center justify-between gap-4 rounded-md border p-3'>
            <div>
              <Label htmlFor='notification-task-enabled'>{t('Enabled')}</Label>
              <p className='text-muted-foreground text-xs'>
                {t('Only enabled tasks receive new events.')}
              </p>
            </div>
            <Switch
              id='notification-task-enabled'
              checked={form.enabled}
              onCheckedChange={(enabled) =>
                setForm((current) => ({ ...current, enabled }))
              }
            />
          </div>
        </div>
        <SheetFooter>
          <SheetClose render={<Button variant='outline' />}>
            {t('Cancel')}
          </SheetClose>
          <Button
            onClick={submit}
            disabled={props.saving || props.bots.length === 0}
          >
            {props.saving && <Loader2 className='mr-2 h-4 w-4 animate-spin' />}
            {t('Save')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

function NotificationTasksPanel(props: {
  tasks: NotificationTask[]
  loading: boolean
  error: boolean
  onRetry: () => void
  onCreate: () => void
  onEdit: (task: NotificationTask) => void
  onDelete: (task: NotificationTask) => void
}) {
  const { t } = useTranslation()
  if (props.loading) return <LoadingList />
  if (props.error) {
    return (
      <ErrorState
        message={t('Failed to load notification tasks')}
        onRetry={props.onRetry}
      />
    )
  }
  if (props.tasks.length === 0) {
    return (
      <EmptyState
        icon={<BellRing className='text-muted-foreground h-9 w-9' />}
        title={t('No notification tasks')}
        text={t(
          'Create a task to send Telegram messages when a supported event occurs.'
        )}
      />
    )
  }
  return (
    <div className='space-y-3'>
      {props.tasks.map((task) => (
        <Card key={task.id} size='sm'>
          <CardHeader>
            <CardTitle className='flex flex-wrap items-center gap-2'>
              {task.name}
              <Badge variant={task.enabled ? 'default' : 'secondary'}>
                {task.enabled ? t('Enabled') : t('Disabled')}
              </Badge>
            </CardTitle>
            <CardDescription>
              {taskEventsFromTask(task).map(event=>t(EVENT_LABEL_KEYS[event.event_type] ?? event.event_name ?? event.event_type)).join(' · ')}
            </CardDescription>
            <CardAction className='flex gap-1'>
              <Button
                variant='ghost'
                size='icon-sm'
                onClick={() => props.onEdit(task)}
                aria-label={t('Edit')}
              >
                <Pencil className='h-4 w-4' />
              </Button>
              <Button
                variant='ghost'
                size='icon-sm'
                onClick={() => props.onDelete(task)}
                aria-label={t('Disable')}
              >
                <PowerOff className='text-destructive h-4 w-4' />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className='grid gap-3 text-sm sm:grid-cols-3'>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Telegram Bot')}
              </span>
              <p>{task.bot_name || `#${task.bot_id}`}</p>
            </div>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Recipients')}
              </span>
              <p>{task.targets?.length ?? 0}</p>
            </div>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Last triggered')}
              </span>
              <p>{formatTime(task.last_triggered_at)}</p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function BotsPanel(props: {
  bots: NotificationBot[]
  loading: boolean
  error: boolean
  testingId: number | null
  onRetry: () => void
  onEdit: (bot: NotificationBot) => void
  onDelete: (bot: NotificationBot) => void
  onTest: (bot: NotificationBot) => void
}) {
  const { t } = useTranslation()
  if (props.loading) return <LoadingList />
  if (props.error) {
    return (
      <ErrorState
        message={t('Failed to load Telegram Bots')}
        onRetry={props.onRetry}
      />
    )
  }
  if (props.bots.length === 0) {
    return (
      <EmptyState
        icon={<Bot className='text-muted-foreground h-9 w-9' />}
        title={t('No Telegram Bots')}
        text={t('Add a Telegram Bot before creating a notification task.')}
      />
    )
  }
  return (
    <div className='space-y-3'>
      {props.bots.map((bot) => (
        <Card key={bot.id} size='sm'>
          <CardHeader>
            <CardTitle className='flex flex-wrap items-center gap-2'>
              {bot.name}
              <Badge variant={bot.enabled ? 'default' : 'secondary'}>
                {bot.enabled ? t('Enabled') : t('Disabled')}
              </Badge>
              {bot.token_configured && (
                <Badge variant='outline'>{t('Token configured')}</Badge>
              )}
            </CardTitle>
            <CardDescription>
              {bot.username ? `@${bot.username}` : t('Telegram Bot')}
            </CardDescription>
            <CardAction className='flex gap-1'>
              <Button
                variant='outline'
                size='sm'
                onClick={() => props.onTest(bot)}
                disabled={props.testingId === bot.id}
              >
                {props.testingId === bot.id ? (
                  <Loader2 className='mr-2 h-4 w-4 animate-spin' />
                ) : (
                  <Send className='mr-2 h-4 w-4' />
                )}
                {t('Test')}
              </Button>
              <Button
                variant='ghost'
                size='icon-sm'
                onClick={() => props.onEdit(bot)}
                aria-label={t('Edit')}
              >
                <Pencil className='h-4 w-4' />
              </Button>
              <Button
                variant='ghost'
                size='icon-sm'
                onClick={() => props.onDelete(bot)}
                aria-label={t('Disable')}
              >
                <PowerOff className='text-destructive h-4 w-4' />
              </Button>
            </CardAction>
          </CardHeader>
          <CardContent className='grid gap-3 text-sm sm:grid-cols-2'>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Last test')}
              </span>
              <p>{formatTime(bot.last_test_at)}</p>
            </div>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Test result')}
              </span>
              <p className={bot.last_test_error ? 'text-destructive' : ''}>
                {bot.last_test_error || (bot.last_test_at ? t('Success') : '-')}
              </p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

function DeliveriesPanel(props: {
  deliveries: NotificationDelivery[]
  loading: boolean
  error: boolean
  onRetry: () => void
}) {
  const { t } = useTranslation()
  if (props.loading) return <LoadingList />
  if (props.error) {
    return (
      <ErrorState
        message={t('Failed to load recent notifications')}
        onRetry={props.onRetry}
      />
    )
  }
  if (props.deliveries.length === 0) {
    return (
      <EmptyState
        icon={<Clock3 className='text-muted-foreground h-9 w-9' />}
        title={t('No recent notifications')}
        text={t('The latest five delivery results will appear here.')}
      />
    )
  }
  return (
    <div className='space-y-3'>
      {props.deliveries.map((delivery) => (
        <Card key={delivery.id} size='sm'>
          <CardHeader>
            <CardTitle className='flex items-center gap-2'>
              {delivery.status === 'success' ? (
                <CheckCircle2 className='h-4 w-4 text-green-600' />
              ) : (
                <XCircle className='text-destructive h-4 w-4' />
              )}
              {delivery.task_name || `#${delivery.task_id}`}
            </CardTitle>
            <CardDescription>
              {delivery.event_type} · {formatTime(delivery.created_at)}
            </CardDescription>
          </CardHeader>
          <CardContent className='grid gap-3 text-sm sm:grid-cols-3'>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Source ID')}
              </span>
              <p className='break-all'>{delivery.source_id || '-'}</p>
            </div>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Recipients')}
              </span>
              <p>{delivery.chat_id || '-'}</p>
            </div>
            <div>
              <span className='text-muted-foreground text-xs'>
                {t('Result')}
              </span>
              <p className={delivery.last_error ? 'text-destructive' : ''}>
                {delivery.last_error || t('Success')}
              </p>
            </div>
          </CardContent>
        </Card>
      ))}
    </div>
  )
}

export function NotificationCenter() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState('tasks')
  const [botSheetOpen, setBotSheetOpen] = useState(false)
  const [taskSheetOpen, setTaskSheetOpen] = useState(false)
  const [editingBot, setEditingBot] = useState<NotificationBot | null>(null)
  const [editingTask, setEditingTask] = useState<NotificationTask | null>(null)
  const [testingId, setTestingId] = useState<number | null>(null)
  const [testTarget, setTestTarget] = useState<{
    botId: number
    chatId: string
    topicId: string
  } | null>(null)

  const botsQuery = useQuery({
    queryKey: ['notification-bots'],
    queryFn: getNotificationBots,
  })
  const tasksQuery = useQuery({
    queryKey: ['notification-tasks'],
    queryFn: getNotificationTasks,
  })
  const eventsQuery = useQuery({
    queryKey: ['notification-event-types'],
    queryFn: getNotificationEventTypes,
  })
  const deliveriesQuery = useQuery({
    queryKey: ['notification-deliveries'],
    queryFn: getNotificationDeliveries,
  })

  const invalidate = (key: string) =>
    queryClient.invalidateQueries({ queryKey: [key] })

  const saveBot = useMutation({
    mutationFn: async (input: NotificationBotInput) => {
      const response = editingBot
        ? updateNotificationBot(editingBot.id, input)
        : createNotificationBot(input)
      const result = await response
      if (result.success === false) throw new Error(result.message)
      return result
    },
    onSuccess: async () => {
      toast.success(t('Telegram Bot saved'))
      setBotSheetOpen(false)
      setEditingBot(null)
      await invalidate('notification-bots')
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : t('Save failed')),
  })

  const saveTask = useMutation({
    mutationFn: async (input: NotificationTaskInput) => {
      const response = editingTask
        ? updateNotificationTask(editingTask.id, input)
        : createNotificationTask(input)
      const result = await response
      if (result.success === false) throw new Error(result.message)
      return result
    },
    onSuccess: async () => {
      toast.success(t('Notification task saved'))
      setTaskSheetOpen(false)
      setEditingTask(null)
      await invalidate('notification-tasks')
    },
    onError: (error) =>
      toast.error(error instanceof Error ? error.message : t('Save failed')),
  })

  const removeBot = async (bot: NotificationBot) => {
    if (!window.confirm(t('Disable this Telegram Bot?'))) return
    try {
      const response = await deleteNotificationBot(bot.id)
      if (response.success === false) {
        toast.error(response.message || t('Operation failed'))
        return
      }
      toast.success(t('Disabled successfully'))
      await invalidate('notification-bots')
    } catch {
      toast.error(t('Operation failed'))
    }
  }

  const removeTask = async (task: NotificationTask) => {
    if (!window.confirm(t('Disable this notification task?'))) return
    try {
      const response = await deleteNotificationTask(task.id)
      if (response.success === false) {
        toast.error(response.message || t('Operation failed'))
        return
      }
      toast.success(t('Disabled successfully'))
      await invalidate('notification-tasks')
    } catch {
      toast.error(t('Operation failed'))
    }
  }

  const canTest =
    testingId === null &&
    testTarget !== null &&
    testTarget.chatId.trim() !== '' &&
    validTopicId(testTarget.topicId)

  const testBot = async () => {
    if (!testTarget || !canTest) return
    const { botId, chatId, topicId } = testTarget
    setTestingId(botId)
    try {
      const response = await testNotificationBot(
        botId,
        chatId.trim(),
        topicId.trim() ? Number(topicId) : undefined
      )
      if (response.success === false) {
        toast.error(response.message || t('Bot test failed'))
      } else {
        toast.success(t('Bot test succeeded'))
        setTestTarget(null)
      }
      await invalidate('notification-bots')
    } catch {
      toast.error(t('Bot test failed'))
    } finally {
      setTestingId(null)
    }
  }

  const actions = useMemo(() => {
    if (tab === 'bots') {
      return (
        <Button
          size='sm'
          onClick={() => {
            setEditingBot(null)
            setBotSheetOpen(true)
          }}
        >
          <Plus className='mr-2 h-4 w-4' />
          {t('Add Telegram Bot')}
        </Button>
      )
    }
    if (tab === 'tasks') {
      return (
        <Button
          size='sm'
          onClick={() => {
            setEditingTask(null)
            setTaskSheetOpen(true)
          }}
          disabled={(botsQuery.data?.length ?? 0) === 0}
        >
          <Plus className='mr-2 h-4 w-4' />
          {t('Create notification task')}
        </Button>
      )
    }
    return null
  }, [botsQuery.data?.length, t, tab])

  return (
    <>
      <SectionPageLayout>
        <SectionPageLayout.Title>
          {t('Notification Center')}
        </SectionPageLayout.Title>
        <SectionPageLayout.Actions>{actions}</SectionPageLayout.Actions>
        <SectionPageLayout.Content>
          <div className='mx-auto w-full max-w-6xl'>
            <Tabs
              value={tab}
              onValueChange={(value) => value && setTab(value)}
              className='gap-4'
            >
              <TabsList>
                <TabsTrigger value='tasks'>
                  {t('Notification tasks')}
                </TabsTrigger>
                <TabsTrigger value='bots'>{t('Telegram Bots')}</TabsTrigger>
                <TabsTrigger value='deliveries'>
                  {t('Recent notifications')}
                </TabsTrigger>
              </TabsList>
              <TabsContent value='tasks'>
                {(botsQuery.data?.length ?? 0) === 0 &&
                  !botsQuery.isLoading && (
                    <Alert className='mb-4'>
                      <Bot className='h-4 w-4' />
                      <AlertDescription>
                        {t(
                          'Add and test a Telegram Bot before creating a notification task.'
                        )}
                      </AlertDescription>
                    </Alert>
                  )}
                <NotificationTasksPanel
                  tasks={tasksQuery.data ?? []}
                  loading={tasksQuery.isLoading}
                  error={tasksQuery.isError}
                  onRetry={() => void tasksQuery.refetch()}
                  onCreate={() => setTaskSheetOpen(true)}
                  onEdit={(task) => {
                    setEditingTask(task)
                    setTaskSheetOpen(true)
                  }}
                  onDelete={(task) => void removeTask(task)}
                />
              </TabsContent>
              <TabsContent value='bots'>
                <BotsPanel
                  bots={botsQuery.data ?? []}
                  loading={botsQuery.isLoading}
                  error={botsQuery.isError}
                  testingId={testingId}
                  onRetry={() => void botsQuery.refetch()}
                  onEdit={(bot) => {
                    setEditingBot(bot)
                    setBotSheetOpen(true)
                  }}
                  onDelete={(bot) => void removeBot(bot)}
                  onTest={(bot) =>
                    setTestTarget({ botId: bot.id, chatId: '', topicId: '' })
                  }
                />
              </TabsContent>
              <TabsContent value='deliveries'>
                <DeliveriesPanel
                  deliveries={deliveriesQuery.data ?? []}
                  loading={deliveriesQuery.isLoading}
                  error={deliveriesQuery.isError}
                  onRetry={() => void deliveriesQuery.refetch()}
                />
              </TabsContent>
            </Tabs>
          </div>
        </SectionPageLayout.Content>
      </SectionPageLayout>

      {testTarget && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && testingId === null) setTestTarget(null)
          }}
        >
          <DialogContent showCloseButton={testingId === null}>
            <DialogHeader>
              <DialogTitle>{t('Test Telegram Bot')}</DialogTitle>
            </DialogHeader>
            <form
              className='grid gap-4 sm:grid-cols-2'
              onSubmit={(event) => {
                event.preventDefault()
                void testBot()
              }}
            >
              <div className='grid gap-2 sm:col-span-2'>
                <Label htmlFor='test-chat-id'>
                  {t('Enter a Chat ID for the test message')}
                </Label>
                <Input
                  id='test-chat-id'
                  value={testTarget.chatId}
                  onChange={(event) =>
                    setTestTarget({ ...testTarget, chatId: event.target.value })
                  }
                />
              </div>
              <TopicIdInput
                value={testTarget.topicId}
                onChange={(topicId) => setTestTarget({ ...testTarget, topicId })}
              />
              <DialogFooter className='sm:col-span-2'>
                <Button
                  type='button'
                  variant='outline'
                  disabled={testingId !== null}
                  onClick={() => setTestTarget(null)}
                >
                  {t('Cancel')}
                </Button>
                <Button type='submit' disabled={!canTest}>
                  {testingId !== null && <Loader2 className='animate-spin' />}
                  {t('Send')}
                </Button>
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
      <BotSheet
        key={`bot-${botSheetOpen ? 'open' : 'closed'}-${editingBot?.id ?? 'new'}`}
        open={botSheetOpen}
        bot={editingBot}
        saving={saveBot.isPending}
        onOpenChange={(open) => {
          setBotSheetOpen(open)
          if (!open) setEditingBot(null)
        }}
        onSave={(input) => saveBot.mutate(input)}
      />
      <TaskSheet
        key={`task-${taskSheetOpen ? 'open' : 'closed'}-${editingTask?.id ?? 'new'}`}
        open={taskSheetOpen}
        task={editingTask}
        bots={botsQuery.data ?? []}
        events={eventsQuery.data ?? []}
        saving={saveTask.isPending}
        onOpenChange={(open) => {
          setTaskSheetOpen(open)
          if (!open) setEditingTask(null)
        }}
        onSave={(input) => saveTask.mutate(input)}
      />
    </>
  )
}

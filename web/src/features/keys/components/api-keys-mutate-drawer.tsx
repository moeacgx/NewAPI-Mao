/*
Copyright (C) 2023-2026 QuantumNous

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as
published by the Free Software Foundation, either version 3 of the
License, or (at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE. See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program. If not, see <https://www.gnu.org/licenses/>.

For commercial licensing, please contact support@quantumnous.com
*/
import { zodResolver } from '@hookform/resolvers/zod'
import { useQuery } from '@tanstack/react-query'
import { ChevronDown, KeyRound, Settings2, WalletCards, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useForm, type SubmitErrorHandler } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { DateTimePicker } from '@/components/datetime-picker'
import {
  SideDrawerSection,
  SideDrawerSectionHeader,
  sideDrawerContentClassName,
  sideDrawerFooterClassName,
  sideDrawerFormClassName,
  sideDrawerHeaderClassName,
  sideDrawerSwitchItemClassName,
} from '@/components/drawer-layout'
import { MultiSelect } from '@/components/multi-select'
import { Button } from '@/components/ui/button'
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@/components/ui/collapsible'
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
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
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { useIsAdmin } from '@/hooks/use-admin'
import { useStatus } from '@/hooks/use-status'
import { getUserModels, getUserGroups } from '@/lib/api'
import { getCurrencyDisplay, getCurrencyLabel } from '@/lib/currency'
import { cn } from '@/lib/utils'

import {
  createApiKey,
  updateApiKey,
  getApiKey,
  getTokenAutoGroups,
} from '../api'
import { ERROR_MESSAGES, SUCCESS_MESSAGES } from '../constants'
import {
  getApiKeyFormSchema,
  type ApiKeyFormValues,
  getApiKeyFormDefaultValues,
  transformFormDataToPayload,
  transformApiKeyToFormDefaults,
} from '../lib'
import {
  createGroupSelectionOptions,
  normalizeGroupSelection,
} from '../lib/group-selection'
import { retainRatioProtection } from '../lib/ratio-protection'
import type { ApiKey } from '../types'
import {
  ApiKeyGroupCombobox,
  type ApiKeyGroupOption,
} from './api-key-group-combobox'
import { ApiKeyRatioProtection } from './api-key-ratio-protection'
import { useApiKeys } from './api-keys-provider'
import { AutoGroupOrderEditor } from './auto-group-order-editor'
import { GroupTagCards } from './group-tag-cards'
import { SelectedGroupOrderList } from './selected-group-order-list'

type ApiKeyMutateDrawerProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated?: (id?: number) => void
  currentRow?: ApiKey
}

export function ApiKeysMutateDrawer({
  open,
  onOpenChange,
  onCreated,
  currentRow,
}: ApiKeyMutateDrawerProps) {
  const { t } = useTranslation()
  const isAdmin = useIsAdmin()
  const isUpdate = !!currentRow
  const currentRowId = currentRow?.id
  const { triggerRefresh } = useApiKeys()
  const { status, loading: statusLoading } = useStatus()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)
  const [groupTag, setGroupTag] = useState('all')
  const [groupPickerOpen, setGroupPickerOpen] = useState(false)
  const groupPickerReturnFocusRef = useRef<HTMLElement | null>(null)
  const groupCardsRef = useRef<HTMLDivElement | null>(null)
  const [initializedTarget, setInitializedTarget] = useState<string | null>(
    null
  )
  const defaultUseAutoGroup = status?.default_use_auto_group === true

  // Fetch models
  const { data: modelsData } = useQuery({
    queryKey: ['user-models'],
    queryFn: getUserModels,
    enabled: open,
    staleTime: 0,
  })

  // Fetch groups
  const {
    data: groupsData,
    isFetched: groupsFetched,
    isFetching: groupsFetching,
  } = useQuery({
    queryKey: ['user-groups'],
    queryFn: getUserGroups,
    enabled: open,
    staleTime: 0,
  })

  const {
    data: apiKeyData,
    isFetched: apiKeyFetched,
    isFetching: apiKeyFetching,
  } = useQuery({
    queryKey: ['api-key', currentRowId],
    queryFn: () => getApiKey(currentRowId ?? 0),
    enabled: open && isUpdate && currentRowId !== undefined,
    staleTime: 0,
  })

  const {
    data: autoGroupsData,
    isFetched: autoGroupsFetched,
    isFetching: autoGroupsFetching,
  } = useQuery({
    queryKey: ['token-auto-groups'],
    queryFn: getTokenAutoGroups,
    enabled: open,
    staleTime: 0,
  })

  const models = useMemo(() => modelsData?.data ?? [], [modelsData?.data])
  const groups = useMemo<ApiKeyGroupOption[]>(
    () =>
      createGroupSelectionOptions(
        groupsData?.data || {},
        apiKeyData?.data?.group_details || []
      ),
    [apiKeyData?.data?.group_details, groupsData?.data]
  )
  const backendHasAuto = groups.some((g) => g.value === 'auto')
  const availableAutoGroupNames = useMemo(
    () => groups.filter((group) => group.value !== 'auto').map((g) => g.value),
    [groups]
  )
  const globalAutoGroups = useMemo(() => {
    const available = new Set(availableAutoGroupNames)
    return (autoGroupsData?.data?.groups || []).filter((group) =>
      available.has(group)
    )
  }, [autoGroupsData, availableAutoGroupNames])
  const globalAutoGroupOptions = useMemo(() => {
    const groupsByValue = new Map(groups.map((group) => [group.value, group]))
    return globalAutoGroups.flatMap((group) => {
      const option = groupsByValue.get(group)
      return option ? [option] : []
    })
  }, [globalAutoGroups, groups])
  const maxAutoGroups =
    Number.isInteger(autoGroupsData?.data?.max_count) &&
    Number(autoGroupsData?.data?.max_count) > 0
      ? Number(autoGroupsData?.data?.max_count)
      : 0
  const schema = useMemo(
    () => getApiKeyFormSchema(t, maxAutoGroups),
    [t, maxAutoGroups]
  )

  const form = useForm<ApiKeyFormValues>({
    resolver: zodResolver(schema),
    defaultValues: getApiKeyFormDefaultValues(defaultUseAutoGroup),
  })

  // Load existing data when updating
  useEffect(() => {
    if (!open) {
      setInitializedTarget(null)
      setGroupTag('all')
      setGroupPickerOpen(false)
      return
    }
    if (
      !groupsFetched ||
      groupsFetching ||
      !autoGroupsFetched ||
      autoGroupsFetching
    ) {
      return
    }
    if (isUpdate && (!apiKeyFetched || apiKeyFetching)) return
    if (!isUpdate && statusLoading) return

    const target = isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
    if (initializedTarget === target) return
    if (isUpdate && currentRow) {
      if (apiKeyData?.success && apiKeyData.data) {
        form.reset(
          transformApiKeyToFormDefaults(
            apiKeyData.data,
            availableAutoGroupNames,
            maxAutoGroups
          )
        )
        setInitializedTarget(target)
      }
    } else {
      form.reset(
        getApiKeyFormDefaultValues(defaultUseAutoGroup && backendHasAuto)
      )
      setInitializedTarget(target)
    }
  }, [
    open,
    isUpdate,
    currentRow,
    form,
    defaultUseAutoGroup,
    statusLoading,
    backendHasAuto,
    groupsFetched,
    groupsFetching,
    autoGroupsFetched,
    autoGroupsFetching,
    apiKeyData,
    apiKeyFetched,
    apiKeyFetching,
    availableAutoGroupNames,
    maxAutoGroups,
    initializedTarget,
  ])

  const formTarget =
    isUpdate && currentRow ? `update:${currentRow.id}` : 'create'
  const isFormInitialized = initializedTarget === formTarget
  const selectedGroups = form.watch('groups')
  const isAutoGroupSelection =
    selectedGroups.length === 1 && selectedGroups[0] === 'auto'
  const hasGroupTags = (groupsData?.group_tags?.length ?? 0) > 0
  const selectedGroupOption = groups.find(
    (group) => group.value === selectedGroups[0]
  )
  const groupSelectionOverLimit =
    !isAutoGroupSelection &&
    maxAutoGroups > 0 &&
    selectedGroups.length > maxAutoGroups
  const groupSelectionDescription =
    maxAutoGroups > 0
      ? t('{{count}} / {{max}} groups selected', {
          count: selectedGroups.length,
          max: maxAutoGroups,
        })
      : t('{{count}} groups selected (unlimited)', {
          count: selectedGroups.length,
        })
  const selectedGroupDescription =
    selectedGroups.length === 0
      ? t('No group selected. Inherit your user group.')
      : groupSelectionDescription
  const disabledGroupValues = useMemo(() => {
    if (
      maxAutoGroups === 0 ||
      isAutoGroupSelection ||
      selectedGroups.length < maxAutoGroups
    ) {
      return []
    }
    const selected = new Set(selectedGroups)
    return groups
      .filter(
        (group) =>
          !selected.has(group.value) &&
          group.value !== 'auto' &&
          group.exclusive !== true
      )
      .map((group) => group.value)
  }, [groups, isAutoGroupSelection, maxAutoGroups, selectedGroups])

  // Preserve historical group references while dropping only selections that
  // the backend can no longer identify.
  useEffect(() => {
    // A stale render must not prune the selections just loaded by form.reset.
    if (
      !isFormInitialized ||
      groups.length === 0 ||
      selectedGroups.length === 0
    ) {
      return
    }
    const available = new Set(groups.map((group) => group.value))
    const next = selectedGroups.filter((group) => available.has(group))
    if (next.length !== selectedGroups.length) {
      form.setValue('groups', next, { shouldDirty: false })
    }
    if (!next.includes('auto')) {
      form.setValue('cross_group_retry', next.length > 1, {
        shouldDirty: false,
      })
    }
  }, [isFormInitialized, groups, form, selectedGroups])

  const onSubmit = async (data: ApiKeyFormValues) => {
    setIsSubmitting(true)
    try {
      const basePayload = transformFormDataToPayload(data, groups)
      if (!isAdmin) delete basePayload.group_channel_ids

      if (isUpdate && currentRow) {
        const result = await updateApiKey({
          ...basePayload,
          id: currentRow.id,
        })
        if (result.success) {
          toast.success(t(SUCCESS_MESSAGES.API_KEY_UPDATED))
          onOpenChange(false)
          triggerRefresh()
        } else {
          toast.error(result.message || t(ERROR_MESSAGES.UPDATE_FAILED))
        }
      } else {
        // Create mode - handle batch creation
        const count = data.tokenCount || 1
        let successCount = 0
        let firstCreatedId: number | undefined

        for (let i = 0; i < count; i++) {
          const result = await createApiKey({
            ...basePayload,
            name:
              i === 0 && data.name
                ? data.name
                : `${data.name || 'default'}-${Math.random().toString(36).slice(2, 8)}`,
          }).catch(() => null)
          if (result?.success) {
            if (successCount === 0) firstCreatedId = result.data?.id
            successCount++
          } else {
            toast.error(result?.message || t(ERROR_MESSAGES.CREATE_FAILED))
            break
          }
        }

        if (successCount > 0) {
          toast.success(
            t('Successfully created {{count}} API Key(s)', {
              count: successCount,
            })
          )
          onCreated?.(firstCreatedId)
          onOpenChange(false)
          triggerRefresh()
        }
      }
    } catch {
      toast.error(t(ERROR_MESSAGES.UNEXPECTED))
    } finally {
      setIsSubmitting(false)
    }
  }

  const onInvalid: SubmitErrorHandler<ApiKeyFormValues> = () => {
    toast.error(t('Please fix the highlighted fields before saving'))
  }

  const handleSetExpiry = (months: number, days: number, hours: number) => {
    if (months === 0 && days === 0 && hours === 0) {
      form.setValue('expired_time', undefined)
      return
    }

    const now = new Date()
    now.setMonth(now.getMonth() + months)
    now.setDate(now.getDate() + days)
    now.setHours(now.getHours() + hours)

    form.setValue('expired_time', now)
  }

  const { meta: currencyMeta } = getCurrencyDisplay()
  const currencyLabel = getCurrencyLabel()
  const tokensOnly = currencyMeta.kind === 'tokens'
  const quotaLabel = t('Total quota ({{currency}})', {
    currency: currencyLabel,
  })
  const quotaPlaceholder = tokensOnly
    ? t('Enter quota in tokens')
    : t('Enter quota in {{currency}}', { currency: currencyLabel })
  const autoGroupsMode = form.watch('auto_groups_mode')
  const unlimitedQuota = form.watch('unlimited_quota')
  const quotaPeriod = form.watch('quota_period')
  const quotaPeriodItems = [
    { value: 'none', label: t('No period limit') },
    { value: 'daily', label: t('Daily') },
    { value: 'weekly', label: t('Weekly') },
  ]

  return (
    <Sheet
      open={open}
      onOpenChange={(v) => {
        onOpenChange(v)
        if (!v) {
          form.reset()
        }
      }}
    >
      <SheetContent
        className={sideDrawerContentClassName('max-w-none sm:!max-w-[620px]')}
      >
        <SheetHeader className={sideDrawerHeaderClassName()}>
          <SheetTitle>
            {isUpdate ? t('Update API Key') : t('Create API Key')}
          </SheetTitle>
          <SheetDescription>
            {isUpdate
              ? t('Update the API key by providing necessary info.')
              : t('Add a new API key by providing necessary info.')}
          </SheetDescription>
        </SheetHeader>
        <Form {...form}>
          <form
            id='api-key-form'
            onSubmit={form.handleSubmit(onSubmit, onInvalid)}
            aria-busy={!isFormInitialized}
            inert={!isFormInitialized || isSubmitting ? true : undefined}
            className={sideDrawerFormClassName('gap-5')}
          >
            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Basic Information')}
                description={t('Set API key basic information')}
                icon={<KeyRound className='size-4' />}
                iconTone='info'
              />
              <FormField
                control={form.control}
                name='name'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Name')}</FormLabel>
                    <FormControl>
                      <Input {...field} placeholder={t('Enter a name')} />
                    </FormControl>
                    <FormMessage />
                  </FormItem>
                )}
              />

              <FormField
                control={form.control}
                name='groups'
                render={({ field }) => {
                  const handleGroupSelect = (
                    selectedValue: string,
                    remove = false
                  ) => {
                    let next: string[]
                    if (!field.value.includes(selectedValue)) {
                      next = [...field.value, selectedValue]
                    } else if (selectedValue === 'auto' && !remove) {
                      next = field.value
                    } else {
                      next = field.value.filter(
                        (value) => value !== selectedValue
                      )
                    }
                    const normalized = normalizeGroupSelection(
                      field.value,
                      next,
                      groups
                    )
                    const replacesSelection =
                      normalized.length === 1 &&
                      (normalized[0] === 'auto' ||
                        groups.some(
                          (group) =>
                            group.value === normalized[0] &&
                            group.exclusive === true
                        ))
                    if (
                      !replacesSelection &&
                      maxAutoGroups > 0 &&
                      normalized.length > maxAutoGroups &&
                      normalized.length > field.value.length
                    ) {
                      form.setError('groups', {
                        type: 'manual',
                        message: t(
                          'A token can select at most {{max}} groups',
                          { max: maxAutoGroups }
                        ),
                      })
                      return
                    }
                    form.clearErrors('groups')
                    field.onChange(normalized)
                    form.setValue(
                      'ratioProtection',
                      retainRatioProtection(
                        form.getValues('ratioProtection'),
                        normalized
                      ),
                      { shouldDirty: true, shouldValidate: true }
                    )
                    const retainedIds = new Set(
                      groups
                        .filter((group) => normalized.includes(group.value))
                        .map((group) => String(group.id))
                    )
                    form.setValue(
                      'group_channel_ids',
                      Object.fromEntries(
                        Object.entries(
                          form.getValues('group_channel_ids') ?? {}
                        ).filter(([id]) => retainedIds.has(id))
                      ),
                      { shouldDirty: true }
                    )
                    form.setValue(
                      'cross_group_retry',
                      normalized.length > 1 || normalized[0] === 'auto',
                      { shouldDirty: true }
                    )
                  }
                  return (
                    <FormItem>
                      <FormLabel>{t('Group')}</FormLabel>
                      <GroupTagCards
                        tags={groupsData?.group_tags ?? []}
                        options={groups}
                        value={groupTag}
                        onChange={setGroupTag}
                        expanded={groupPickerOpen}
                        containerRef={groupCardsRef}
                        onActivate={(element) => {
                          groupPickerReturnFocusRef.current = element
                          setGroupPickerOpen(true)
                        }}
                        disabled={isSubmitting}
                      />
                      <FormControl>
                        <ApiKeyGroupCombobox
                          options={groups}
                          tags={groupsData?.group_tags}
                          activeTag={groupTag}
                          onActiveTagChange={setGroupTag}
                          open={groupPickerOpen}
                          onOpenChange={setGroupPickerOpen}
                          returnFocusRef={groupPickerReturnFocusRef}
                          anchorRef={hasGroupTags ? groupCardsRef : undefined}
                          hideTagFilter
                          selectedValues={field.value}
                          disabledValues={disabledGroupValues}
                          onValueChange={handleGroupSelect}
                          placeholder={t('Select a group')}
                        />
                      </FormControl>
                      {hasGroupTags && selectedGroups.length === 1 && (
                        <div className='bg-muted/40 flex min-w-0 items-center gap-2 rounded-lg border px-3 py-2'>
                          <span className='min-w-0 flex-1'>
                            <span
                              title={
                                selectedGroupOption?.label ?? selectedGroups[0]
                              }
                              className='block truncate text-sm font-medium'
                            >
                              {selectedGroupOption?.label ?? selectedGroups[0]}
                            </span>
                            {selectedGroupOption?.desc && (
                              <span className='text-muted-foreground block truncate text-xs'>
                                {selectedGroupOption.desc}
                              </span>
                            )}
                          </span>
                          <Button
                            type='button'
                            variant='ghost'
                            size='icon-sm'
                            disabled={isSubmitting}
                            aria-label={t('Remove {{group}}', {
                              group:
                                selectedGroupOption?.label ?? selectedGroups[0],
                            })}
                            onClick={() =>
                              handleGroupSelect(selectedGroups[0], true)
                            }
                          >
                            <X aria-hidden='true' />
                          </Button>
                        </div>
                      )}
                      {!isAutoGroupSelection && (
                        <FormDescription
                          className={
                            groupSelectionOverLimit
                              ? 'text-destructive'
                              : undefined
                          }
                        >
                          {groupSelectionOverLimit
                            ? t('A token can select at most {{max}} groups', {
                                max: maxAutoGroups,
                              })
                            : selectedGroupDescription}
                        </FormDescription>
                      )}
                      <FormMessage />
                    </FormItem>
                  )
                }}
              />

              {selectedGroups.length > 1 && !isAutoGroupSelection && (
                <SelectedGroupOrderList
                  value={selectedGroups}
                  options={groups}
                  onChange={(next) => {
                    form.clearErrors('groups')
                    form.setValue('groups', next, {
                      shouldDirty: true,
                      shouldValidate: true,
                    })
                    form.setValue(
                      'ratioProtection',
                      retainRatioProtection(
                        form.getValues('ratioProtection'),
                        next
                      ),
                      { shouldDirty: true, shouldValidate: true }
                    )
                    const retainedIds = new Set(
                      groups
                        .filter((group) => next.includes(group.value))
                        .map((group) => String(group.id))
                    )
                    form.setValue(
                      'group_channel_ids',
                      Object.fromEntries(
                        Object.entries(
                          form.getValues('group_channel_ids') ?? {}
                        ).filter(([id]) => retainedIds.has(id))
                      ),
                      { shouldDirty: true }
                    )
                    form.setValue('cross_group_retry', next.length > 1, {
                      shouldDirty: true,
                    })
                  }}
                />
              )}

              <FormField
                control={form.control}
                name='ratioProtection'
                render={({ field }) => (
                  <FormItem>
                    <ApiKeyRatioProtection
                      value={field.value}
                      onChange={field.onChange}
                      selectedGroups={selectedGroups}
                      options={groups}
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />

              {isAdmin && selectedGroups.some((value) => value !== 'auto') && (
                <FormField
                  control={form.control}
                  name='group_channel_ids'
                  render={({ field }) => (
                    <FormItem className='bg-muted/20 rounded-lg border p-3'>
                      <FormLabel>
                        {t('Channel restrictions (admin only)')}
                      </FormLabel>
                      <FormDescription>
                        {t(
                          'Leave empty for normal routing. Each group only uses its specified channel.'
                        )}
                      </FormDescription>
                      {selectedGroups.map((code) => {
                        const group = groups.find(
                          (option) => option.value === code
                        )
                        if (!group?.id || code === 'auto') return null
                        const id = String(group.id)
                        return (
                          <div
                            key={id}
                            className='grid gap-2 sm:grid-cols-[1fr_9rem] sm:items-center'
                          >
                            <label
                              htmlFor={`group-channel-${id}`}
                              className='min-w-0 text-sm break-words'
                            >
                              {group.label}
                            </label>
                            <Input
                              id={`group-channel-${id}`}
                              type='number'
                              min={1}
                              max={2147483647}
                              step={1}
                              placeholder={t('Channel ID')}
                              aria-label={t('Channel ID for {{name}}', {
                                name: group.label,
                              })}
                              disabled={isSubmitting}
                              value={field.value?.[id] ?? ''}
                              onChange={(event) => {
                                const next = { ...field.value }
                                if (event.target.value === '') delete next[id]
                                else next[id] = Number(event.target.value)
                                field.onChange(next)
                              }}
                            />
                          </div>
                        )
                      })}
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {selectedGroups.length === 1 && selectedGroups[0] === 'auto' && (
                <FormField
                  control={form.control}
                  name='auto_groups'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Auto group order')}</FormLabel>
                      <FormDescription>
                        {t(
                          'Choose and order the groups this API key will try.'
                        )}
                      </FormDescription>
                      <FormControl>
                        <AutoGroupOrderEditor
                          value={field.value}
                          mode={autoGroupsMode}
                          options={groups}
                          globalOptions={globalAutoGroupOptions}
                          maxCount={maxAutoGroups}
                          onChange={(value) => {
                            form.setValue('auto_groups_mode', value.mode, {
                              shouldDirty: true,
                              shouldValidate: false,
                            })
                            form.setValue(
                              'auto_groups',
                              maxAutoGroups > 0
                                ? value.groups.slice(0, maxAutoGroups)
                                : value.groups,
                              {
                                shouldDirty: true,
                                shouldValidate: true,
                              }
                            )
                          }}
                        />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              {selectedGroups.length === 1 && selectedGroups[0] === 'auto' && (
                <FormField
                  control={form.control}
                  name='cross_group_retry'
                  render={({ field }) => (
                    <FormItem className={sideDrawerSwitchItemClassName()}>
                      <div className='flex flex-col gap-0.5'>
                        <FormLabel className='text-sm'>
                          {t('Cross-group retry')}
                        </FormLabel>
                        <FormDescription className='line-clamp-2 text-xs sm:line-clamp-none'>
                          {t(
                            'When enabled, if channels in the current group fail, it will try channels in the next group in order.'
                          )}
                        </FormDescription>
                      </div>
                      <FormControl>
                        <Switch
                          checked={!!field.value}
                          onCheckedChange={field.onChange}
                        />
                      </FormControl>
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name='expired_time'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Expiration Time')}</FormLabel>
                    <div className='grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center'>
                      <FormControl>
                        <DateTimePicker
                          value={field.value}
                          onChange={field.onChange}
                          placeholder={t('Never expires')}
                          className='min-w-0 [&_input[type=time]]:w-24 sm:[&_input[type=time]]:w-32'
                        />
                      </FormControl>
                      <div className='grid grid-cols-4 gap-2 sm:flex'>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 0)}
                        >
                          {t('Never')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(1, 0, 0)}
                        >
                          {t('1 Month')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 1, 0)}
                        >
                          {t('1 Day')}
                        </Button>
                        <Button
                          type='button'
                          variant='outline'
                          size='sm'
                          className='px-2 text-xs sm:px-3 sm:text-sm'
                          onClick={() => handleSetExpiry(0, 0, 1)}
                        >
                          {t('1 Hour')}
                        </Button>
                      </div>
                    </div>
                    <FormMessage />
                  </FormItem>
                )}
              />

              {!isUpdate && (
                <FormField
                  control={form.control}
                  name='tokenCount'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Quantity')}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          min='1'
                          placeholder={t('Number of keys to create')}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseInt(e.target.value, 10) || 1
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {t(
                          'Create multiple API keys at once (random suffix will be added to names)'
                        )}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}
            </SideDrawerSection>

            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Period quota')}
                description={t(
                  'Daily or weekly spending cap. The used amount is restored when the period resets.'
                )}
                icon={<WalletCards className='size-4' />}
                iconTone='success'
              />
              <FormField
                control={form.control}
                name='quota_period'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>{t('Period quota cycle')}</FormLabel>
                    <Select
                      items={quotaPeriodItems}
                      value={field.value}
                      onValueChange={field.onChange}
                    >
                      <FormControl>
                        <SelectTrigger className='w-full'>
                          <SelectValue />
                        </SelectTrigger>
                      </FormControl>
                      <SelectContent alignItemWithTrigger={false}>
                        <SelectGroup>
                          <SelectItem value='none'>
                            {t('No period limit')}
                          </SelectItem>
                          <SelectItem value='daily'>{t('Daily')}</SelectItem>
                          <SelectItem value='weekly'>{t('Weekly')}</SelectItem>
                        </SelectGroup>
                      </SelectContent>
                    </Select>
                    <FormDescription>
                      {t(
                        'Set a separate daily or weekly quota for this API key.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name='quota_period_limit_dollars'
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Period quota ({{currency}})', {
                        currency: currencyLabel,
                      })}
                    </FormLabel>
                    <FormControl>
                      <Input
                        {...field}
                        type='number'
                        min={0}
                        step={tokensOnly ? 1 : 0.01}
                        disabled={quotaPeriod === 'none'}
                        placeholder={quotaPlaceholder}
                        onChange={(e) =>
                          field.onChange(Number.parseFloat(e.target.value) || 0)
                        }
                      />
                    </FormControl>
                    <FormDescription>
                      {tokensOnly
                        ? t('Enter the quota amount in tokens')
                        : t('Enter the quota amount in {{currency}}', {
                            currency: currencyLabel,
                          })}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            <SideDrawerSection>
              <SideDrawerSectionHeader
                title={t('Total quota')}
                description={t(
                  'Lifetime quota that does not reset with the period. Making it unlimited keeps the period quota and your account balance unchanged.'
                )}
                icon={<WalletCards className='size-4' />}
                iconTone='success'
              />
              {!unlimitedQuota && (
                <FormField
                  control={form.control}
                  name='remain_quota_dollars'
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{quotaLabel}</FormLabel>
                      <FormControl>
                        <Input
                          {...field}
                          type='number'
                          step={tokensOnly ? 1 : 0.01}
                          placeholder={quotaPlaceholder}
                          onChange={(e) =>
                            field.onChange(
                              Number.parseFloat(e.target.value) || 0
                            )
                          }
                        />
                      </FormControl>
                      <FormDescription>
                        {tokensOnly
                          ? t('Enter the quota amount in tokens')
                          : t('Enter the quota amount in {{currency}}', {
                              currency: currencyLabel,
                            })}
                      </FormDescription>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              )}

              <FormField
                control={form.control}
                name='unlimited_quota'
                render={({ field }) => (
                  <FormItem className={sideDrawerSwitchItemClassName()}>
                    <div className='flex flex-col gap-0.5'>
                      <FormLabel className='text-sm'>
                        {t('Unlimited total quota')}
                      </FormLabel>
                      <FormDescription className='text-xs'>
                        {t('Does not turn off the period quota above')}
                      </FormDescription>
                    </div>
                    <FormControl>
                      <Switch
                        checked={field.value}
                        onCheckedChange={field.onChange}
                      />
                    </FormControl>
                  </FormItem>
                )}
              />
            </SideDrawerSection>

            <Collapsible open={advancedOpen} onOpenChange={setAdvancedOpen}>
              <SideDrawerSection>
                <CollapsibleTrigger
                  render={
                    <button
                      type='button'
                      className='hover:bg-muted/40 flex w-full items-center gap-3 rounded-md py-1.5 text-left transition-colors'
                    />
                  }
                >
                  <SideDrawerSectionHeader
                    className='flex-1'
                    title={t('Advanced Settings')}
                    description={t('Set API key access restrictions')}
                    icon={<Settings2 className='size-4' />}
                  />
                  <ChevronDown
                    className={cn(
                      'text-muted-foreground size-4 shrink-0 transition-transform',
                      advancedOpen && 'rotate-180'
                    )}
                  />
                </CollapsibleTrigger>
                <CollapsibleContent>
                  <div className='flex flex-col gap-4 pt-2'>
                    <FormField
                      control={form.control}
                      name='model_limits'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>{t('Model Limits')}</FormLabel>
                          <FormControl>
                            <MultiSelect
                              options={models.map((m) => ({
                                label: m,
                                value: m,
                              }))}
                              selected={field.value}
                              onChange={field.onChange}
                              placeholder={t(
                                'Select models (empty for allow all)'
                              )}
                            />
                          </FormControl>
                          <FormDescription>
                            {t('Limit which models can be used with this key')}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />

                    <FormField
                      control={form.control}
                      name='allow_ips'
                      render={({ field }) => (
                        <FormItem>
                          <FormLabel>
                            {t('IP Whitelist (supports CIDR)')}
                          </FormLabel>
                          <FormControl>
                            <Textarea
                              {...field}
                              className='min-h-20 resize-none'
                              placeholder={t(
                                'One IP per line (empty for no restriction)'
                              )}
                              rows={3}
                            />
                          </FormControl>
                          <FormDescription>
                            {t(
                              'Do not over-trust this feature. IP may be spoofed. Please use with nginx, CDN and other gateways.'
                            )}
                          </FormDescription>
                          <FormMessage />
                        </FormItem>
                      )}
                    />
                  </div>
                </CollapsibleContent>
              </SideDrawerSection>
            </Collapsible>
          </form>
        </Form>
        <SheetFooter className={sideDrawerFooterClassName()}>
          <SheetClose
            render={<Button variant='outline' className='w-full sm:w-auto' />}
          >
            {t('Close')}
          </SheetClose>
          <Button
            type='button'
            onClick={form.handleSubmit(onSubmit, onInvalid)}
            disabled={!isFormInitialized || isSubmitting}
            className='w-full sm:w-auto'
          >
            {isSubmitting ? t('Saving...') : t('Save changes')}
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  )
}

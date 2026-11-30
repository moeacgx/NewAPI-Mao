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
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { Plus, Trash2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useFieldArray, useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { useNavigate } from '@tanstack/react-router'
import { toast } from 'sonner'

import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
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
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { Textarea } from '@/components/ui/textarea'
import { sanitizeAuthRedirect } from '@/features/auth/lib/auth-redirect'
import { useAuthStore } from '@/stores/auth-store'
import { z } from 'zod'

import { createSupplierApplication } from './api'
import { getSupplierErrorKey, isSupplierDuplicateError } from './errors'
import { getSupplierLabels } from './labels'
import { sanitizeSupplierDraft } from './draft-security'
import { ModelTagInput } from './model-tag-input'
import {
  SUPPLIER_MAX_GROUPS,
  supplierApplicationSchema,
  supplierContactTypes,
  supplierPlatforms,
  type SupplierApplicationFormValues,
} from './schema'

const emptyGroup = {
  group_name: '',
  platform: 'openai',
  ratio: '1',
  models: [],
  description: '',
} satisfies SupplierApplicationFormValues['groups'][number]

const defaultValues: SupplierApplicationFormValues = {
  site_name: '',
  site_url: '',
  contact_type: 'wechat',
  contact: '',
  remark: '',
  groups: [emptyGroup],
}

const DRAFT_PREFIX = 'supplier-application-draft:v1:'
const SUPPLIER_APPLICATION_PATH = '/supplier-applications'
const supplierApplicationDraftSchema = z.object({
  site_name: z.string(),
  site_url: z.string(),
  contact_type: z.enum(supplierContactTypes),
  contact: z.string(),
  remark: z.string(),
  groups: z.array(z.object({
    group_name: z.string(),
    platform: z.enum(supplierPlatforms),
    ratio: z.string(),
    models: z.array(z.string()),
    description: z.string(),
  })).min(1).max(SUPPLIER_MAX_GROUPS),
})

function readDraft(key: string): { values: SupplierApplicationFormValues; containsCredential: boolean } | undefined {
  let raw: string | null
  try {
    raw = window.localStorage.getItem(key)
  } catch {
    return
  }
  if (!raw) return

  try {
    if (raw.length <= 256_000) {
      const parsed = supplierApplicationDraftSchema.safeParse(JSON.parse(raw))
      if (parsed.success) {
        const sanitized = sanitizeSupplierDraft(parsed.data)
        if (sanitized.containsCredential) {
          try { window.localStorage.removeItem(key) } catch { /* storage unavailable */ }
        }
        return { values: sanitized.value as SupplierApplicationFormValues, containsCredential: sanitized.containsCredential }
      }
    }
  } catch {
    // A corrupt draft should not prevent the public form from loading.
  }

  try { window.localStorage.removeItem(key) } catch { /* storage unavailable */ }
  return
}

function getInitialDraft(userId?: string | number) {
  const normalizedUserId = userId === undefined ? undefined : String(userId)
  const userKey = `${DRAFT_PREFIX}${normalizedUserId ?? 'guest'}`
  const userDraft = readDraft(userKey)
  if (userDraft || !normalizedUserId) return { key: userKey, ...userDraft, values: userDraft?.values }

  const guestKey = `${DRAFT_PREFIX}guest`
  const guestDraft = readDraft(guestKey)
  if (!guestDraft) return { key: userKey, values: undefined, containsCredential: false }
  if (guestDraft.containsCredential) {
    return { key: guestKey, ...guestDraft, values: guestDraft.values }
  }
  try {
    window.localStorage.setItem(userKey, JSON.stringify(guestDraft.values))
    window.localStorage.removeItem(guestKey)
    return { key: userKey, ...guestDraft, values: guestDraft.values }
  } catch {
    return { key: guestKey, ...guestDraft, values: guestDraft.values }
  }
}

export function SupplierApplicationForm(props: { onSubmitted: () => void }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const auth = useAuthStore((state) => state.auth)
  const queryClient = useQueryClient()
  const labels = getSupplierLabels(t)
  const [serverError, setServerError] = useState('')
  // A ref closes the gap between a second click and the pending re-render.
  const submitting = useRef(false)
  const draftKey = `${DRAFT_PREFIX}${auth.user?.id ?? 'guest'}`
  const [initialDraft] = useState(() => getInitialDraft(auth.user?.id))
  const [draftWarning, setDraftWarning] = useState(Boolean(initialDraft.containsCredential))
  const form = useForm<SupplierApplicationFormValues>({
    resolver: zodResolver(supplierApplicationSchema),
    defaultValues: initialDraft.values ?? defaultValues,
  })
  const draftSourceKey = useRef(initialDraft.key)
  const historicalCredentialDraft = useRef(
    initialDraft.containsCredential && initialDraft.values
      ? { key: initialDraft.key, values: initialDraft.values }
      : undefined
  )
  const activeDraftKey = useRef(draftKey)
  useEffect(() => {
    const subscription = form.watch((values, info) => {
      if (activeDraftKey.current !== draftKey) return
      if (info.name === undefined && info.type === undefined) return
      const sanitized = sanitizeSupplierDraft(values)
      setDraftWarning((current) => current || sanitized.containsCredential)
      try { window.localStorage.setItem(draftKey, JSON.stringify(sanitized.value)) } catch { /* storage unavailable */ }
    })
    return () => subscription.unsubscribe()
  }, [draftKey, form])
  useEffect(() => {
    if (activeDraftKey.current === draftKey) return
    const nextDraft = getInitialDraft(auth.user?.id)
    const retainedGuestDraft = activeDraftKey.current === `${DRAFT_PREFIX}guest` &&
      nextDraft.values === undefined &&
      historicalCredentialDraft.current?.key === `${DRAFT_PREFIX}guest`
        ? historicalCredentialDraft.current
        : undefined
    const restoredDraft = retainedGuestDraft
      ? { ...nextDraft, key: retainedGuestDraft.key, values: retainedGuestDraft.values, containsCredential: true }
      : nextDraft
    draftSourceKey.current = restoredDraft.key
    form.reset(restoredDraft.values ?? defaultValues)
    activeDraftKey.current = draftKey
    setDraftWarning(Boolean(restoredDraft.containsCredential))
  }, [auth.user?.id, draftKey, form])
  const groups = useFieldArray({ control: form.control, name: 'groups' })
  const mutation = useMutation({
    mutationFn: createSupplierApplication,
    // Mutation callbacks survive unmounting; bind them to the submitting user.
    onMutate: () => useAuthStore.getState().auth.user?.id,
    onSuccess: (_application, _values, submittedUserId) => {
      if (
        submittedUserId === undefined ||
        useAuthStore.getState().auth.user?.id !== submittedUserId
      ) {
        return
      }
      void queryClient.invalidateQueries({
        queryKey: ['supplier-applications', submittedUserId],
      })
      form.reset(defaultValues)
      try {
        window.localStorage.removeItem(draftKey)
        if (draftSourceKey.current !== draftKey) {
          window.localStorage.removeItem(draftSourceKey.current)
        }
      } catch {
        // Storage may be disabled by the browser.
      }
      setServerError('')
      toast.success(t('Application submitted.'))
      props.onSubmitted()
    },
    onError: (error, _values, submittedUserId) => {
      if (
        submittedUserId === undefined ||
        useAuthStore.getState().auth.user?.id !== submittedUserId
      ) {
        return
      }
      // Entered values stay in the form so the applicant can correct and retry.
      setServerError(
        getSupplierErrorKey(error, 'Could not submit the application.')
      )
      if (isSupplierDuplicateError(error)) {
        void queryClient.invalidateQueries({
          queryKey: ['supplier-applications', submittedUserId],
        })
      }
    },
    onSettled: () => {
      submitting.current = false
    },
  })
  const pending = mutation.isPending

  return (
    <Form {...form}>
      <form
        className='space-y-6'
        noValidate
        onSubmit={(event) => {
          event.preventDefault()
          if (submitting.current) return
          if (!auth.user || !auth.accessToken) {
            const sanitized = sanitizeSupplierDraft(form.getValues())
            setDraftWarning((current) => current || sanitized.containsCredential)
            try {
              window.localStorage.setItem(
                `${DRAFT_PREFIX}guest`,
                JSON.stringify(sanitized.value)
              )
            } catch {
              // Storage may be disabled by the browser.
            }
            const redirect =
              sanitizeAuthRedirect(
                SUPPLIER_APPLICATION_PATH,
                window.location.origin
              ) ?? SUPPLIER_APPLICATION_PATH
            void navigate({ to: '/sign-in', search: { redirect } })
            return
          }
          void form.handleSubmit((values) => {
            submitting.current = true
            setServerError('')
            mutation.mutate(values)
          })(event)
        }}
      >
        <fieldset disabled={pending} className='min-w-0 space-y-4'>
          <legend className='text-base font-semibold'>
            {t('Site information')}
          </legend>
          <div className='grid gap-4 md:grid-cols-2'>
            <FormField
              control={form.control}
              name='site_name'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Site name')}</FormLabel>
                  <FormControl>
                    <Input {...field} autoComplete='off' />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='site_url'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>
                    {t('Site URL')}{' '}
                    <span className='text-muted-foreground font-normal'>
                      ({t('optional')})
                    </span>
                  </FormLabel>
                  <FormControl>
                    <Input
                      {...field}
                      type='url'
                      inputMode='url'
                      placeholder='https://'
                      autoComplete='off'
                    />
                  </FormControl>
                  <FormDescription>
                    {t('Saved as reference only. We never visit this address.')}
                  </FormDescription>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='contact_type'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Contact type')}</FormLabel>
                  <FormControl>
                    <NativeSelect {...field} className='w-full'>
                      {supplierContactTypes.map((value) => (
                        <NativeSelectOption key={value} value={value}>
                          {labels.contactType[value]}
                        </NativeSelectOption>
                      ))}
                    </NativeSelect>
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
            <FormField
              control={form.control}
              name='contact'
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{t('Contact')}</FormLabel>
                  <FormControl>
                    <Input {...field} autoComplete='off' />
                  </FormControl>
                  <FormMessage />
                </FormItem>
              )}
            />
          </div>
          <FormField
            control={form.control}
            name='remark'
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  {t('Remarks')}{' '}
                  <span className='text-muted-foreground font-normal'>
                    ({t('optional')})
                  </span>
                </FormLabel>
                <FormControl>
                  <Textarea {...field} className='min-h-24 resize-y' />
                </FormControl>
                <FormDescription>
                  {t(
                    'Top-up ratio, settlement method, and any other cooperation terms.'
                  )}
                </FormDescription>
                <FormMessage />
              </FormItem>
            )}
          />
        </fieldset>

        <fieldset disabled={pending} className='min-w-0 space-y-4'>
          <div className='flex flex-wrap items-center justify-between gap-2'>
            <legend className='text-base font-semibold'>
              {t('Groups you can supply')}
            </legend>
            <span
              className='text-muted-foreground text-sm tabular-nums'
              aria-live='polite'
            >
              {t('{{count}} / {{max}} groups', {
                count: groups.fields.length,
                max: SUPPLIER_MAX_GROUPS,
              })}
            </span>
          </div>
          <p className='text-muted-foreground text-sm'>
            {t(
              'Enter each ratio exactly as your own site defines it. It is saved as entered and is not converted to this platform billing ratios.'
            )}
          </p>
          {groups.fields.map((item, index) => (
            <section
              key={item.id}
              aria-label={t('Group {{index}}', { index: index + 1 })}
              className='bg-muted/20 min-w-0 space-y-4 rounded-lg border p-4'
            >
              <div className='flex items-center justify-between gap-2'>
                <h3 className='text-sm font-semibold'>
                  {t('Group {{index}}', { index: index + 1 })}
                </h3>
                <Button
                  type='button'
                  variant='ghost'
                  size='sm'
                  disabled={groups.fields.length <= 1}
                  aria-label={t('Remove group {{index}}', { index: index + 1 })}
                  onClick={() => groups.remove(index)}
                >
                  <Trash2 aria-hidden='true' />
                  {t('Remove')}
                </Button>
              </div>
              <div className='grid gap-4 md:grid-cols-3'>
                <FormField
                  control={form.control}
                  name={`groups.${index}.group_name`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Group name')}</FormLabel>
                      <FormControl>
                        <Input {...field} autoComplete='off' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`groups.${index}.platform`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Platform')}</FormLabel>
                      <FormControl>
                        <NativeSelect {...field} className='w-full'>
                          {supplierPlatforms.map((value) => (
                            <NativeSelectOption key={value} value={value}>
                              {labels.platform[value]}
                            </NativeSelectOption>
                          ))}
                        </NativeSelect>
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
                <FormField
                  control={form.control}
                  name={`groups.${index}.ratio`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>{t('Ratio')}</FormLabel>
                      <FormControl>
                        <Input {...field} inputMode='decimal' />
                      </FormControl>
                      <FormMessage />
                    </FormItem>
                  )}
                />
              </div>
              <FormField
                control={form.control}
                name={`groups.${index}.models`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Main models')}{' '}
                      <span className='text-muted-foreground font-normal'>
                        ({t('optional')})
                      </span>
                    </FormLabel>
                    <ModelTagInput
                      id={`supplier-group-${item.id}-models`}
                      value={field.value}
                      onChange={field.onChange}
                      disabled={pending}
                    />
                    <FormMessage />
                  </FormItem>
                )}
              />
              <FormField
                control={form.control}
                name={`groups.${index}.description`}
                render={({ field }) => (
                  <FormItem>
                    <FormLabel>
                      {t('Notes')}{' '}
                      <span className='text-muted-foreground font-normal'>
                        ({t('optional')})
                      </span>
                    </FormLabel>
                    <FormControl>
                      <Textarea {...field} className='min-h-20 resize-y' />
                    </FormControl>
                    <FormDescription>
                      {t(
                        'For example: genuine upstream or not, can be re-exposed, injection, distillation, concurrency limit.'
                      )}
                    </FormDescription>
                    <FormMessage />
                  </FormItem>
                )}
              />
            </section>
          ))}
          {form.formState.errors.groups?.root?.message && (
            <p role='alert' className='text-destructive text-sm'>
              {t(form.formState.errors.groups.root.message)}
            </p>
          )}
          {form.formState.errors.groups?.message && (
            <p role='alert' className='text-destructive text-sm'>
              {t(form.formState.errors.groups.message)}
            </p>
          )}
          <Button
            type='button'
            variant='outline'
            disabled={groups.fields.length >= SUPPLIER_MAX_GROUPS}
            onClick={() => groups.append({ ...emptyGroup, models: [] })}
          >
            <Plus aria-hidden='true' />
            {t('Add group')}
          </Button>
        </fieldset>

        {draftWarning && (
          <Alert role='alert'>
            <AlertDescription>
              {t('Values that look like credentials are omitted from browser drafts. They remain in this form, but detection is limited; do not enter API keys or other secrets.')}
            </AlertDescription>
          </Alert>
        )}
        {serverError && (
          <Alert variant='destructive'>
            <AlertDescription>{t(serverError)}</AlertDescription>
          </Alert>
        )}
        <div className='flex flex-wrap items-center gap-3 border-t pt-4'>
          <Button type='submit' disabled={pending}>
            {pending ? t('Submitting...') : t('Submit application')}
          </Button>
        </div>
      </form>
    </Form>
  )
}

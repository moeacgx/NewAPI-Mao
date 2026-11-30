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

import React, { useState, useEffect, useRef } from 'react';
import {
  Form,
  Input,
  Select,
  TextArea,
  Button,
  Banner,
  Space,
  Typography,
  Card,
  Tag,
  TagInput,
} from '@douyinfe/semi-ui';
import { IconPlus, IconDeleteStroked, IconAlertCircle } from '@douyinfe/semi-icons';
import { useTranslation } from 'react-i18next';
import { API, showError, showSuccess, readStoredUser } from '../../helpers';
import { sanitizeSupplierDraft } from '../../../../src/features/supplier-applications/draft-security';

const { Text } = Typography;

const SUPPLIER_MAX_GROUPS = 20;
const SUPPLIER_MAX_MODELS = 20;
const SUPPLIER_RATIO_MIN = 0.0001;
const SUPPLIER_RATIO_MAX = 1000;
const DRAFT_PREFIX = 'supplier-application-draft:v1:';
const EMPTY_GROUP = {
  group_name: '',
  platform: 'openai',
  ratio: '1',
  models: [],
  description: '',
};
const EMPTY_VALUES = {
  site_name: '',
  site_url: '',
  contact_type: 'wechat',
  contact: '',
  remark: '',
};

function readDraft(key) {
  let raw;
  try {
    raw = globalThis.localStorage.getItem(key);
  } catch (_) {
    return null;
  }
  if (!raw) return null;

  try {
    if (raw.length <= 256000) {
      const draft = JSON.parse(raw);
      if (
        draft && typeof draft === 'object' && !Array.isArray(draft) &&
        draft.values && typeof draft.values === 'object' && !Array.isArray(draft.values) &&
        Array.isArray(draft.groups) && draft.groups.length >= 1 &&
        draft.groups.length <= SUPPLIER_MAX_GROUPS
      ) {
        const groupsValid = draft.groups.every((group) =>
          group && typeof group === 'object' && !Array.isArray(group) &&
          typeof group.group_name === 'string' && group.group_name.length <= 64 &&
          platforms.some((platform) => platform.value === group.platform) &&
          typeof group.ratio === 'string' && group.ratio.length <= 32 &&
          Array.isArray(group.models) && group.models.length <= SUPPLIER_MAX_MODELS &&
          group.models.every((model) => typeof model === 'string' && model.length <= 100) &&
          typeof group.description === 'string' && group.description.length <= 500
        );
        const values = Object.fromEntries(Object.keys(EMPTY_VALUES).map((field) => [
          field, draft.values[field] ?? EMPTY_VALUES[field],
        ]));
        if (
          groupsValid &&
          contactTypes.some((contactType) => contactType.value === values.contact_type) &&
          Object.keys(EMPTY_VALUES).every((field) => typeof values[field] === 'string') &&
          values.site_name.length <= 100 && values.site_url.length <= 500 &&
          values.contact.length <= 200 && values.remark.length <= 2000
        ) {
          const normalized = { values, groups: draft.groups.map((group) => ({ ...EMPTY_GROUP, ...group })) };
          const sanitized = sanitizeSupplierDraft(normalized);
          if (sanitized.containsCredential) {
            try { globalThis.localStorage.removeItem(key); } catch (_) { /* Browser storage is optional. */ }
          }
          return { ...sanitized.value, containsCredential: sanitized.containsCredential };
        }
      }
    }
  } catch (_) {
    // Corrupt drafts must not prevent the public form from loading.
  }

  try { globalThis.localStorage.removeItem(key); } catch (_) { /* Browser storage is optional. */ }
  return null;
}

const contactTypes = [
  { value: 'wechat', label: 'WeChat' },
  { value: 'qq', label: 'QQ' },
  { value: 'telegram', label: 'Telegram' },
  { value: 'email', label: 'Email' },
  { value: 'phone', label: 'Phone' },
  { value: 'other', label: 'Other' },
];

const platforms = [
  { value: 'openai', label: 'OpenAI' },
  { value: 'anthropic', label: 'Anthropic' },
  { value: 'gemini', label: 'Gemini' },
  { value: 'grok', label: 'Grok' },
  { value: 'deepseek', label: 'DeepSeek' },
  { value: 'other', label: 'Other' },
];

function isValidUrl(value) {
  if (!value || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return (
      (url.protocol === 'http:' || url.protocol === 'https:') &&
      url.hostname !== '' &&
      url.username === '' &&
      url.password === ''
    );
  } catch {
    return false;
  }
}

function parseRatio(value) {
  const text = String(value).trim();
  if (!/^\d+(\.\d{1,4})?$/.test(text)) return null;
  const ratio = Number(text);
  if (!Number.isFinite(ratio)) return null;
  if (ratio < SUPPLIER_RATIO_MIN || ratio > SUPPLIER_RATIO_MAX) return null;
  return ratio;
}

const SupplierApplicationForm = () => {
  const { t } = useTranslation();
  const user = readStoredUser();
  const draftKey = `${DRAFT_PREFIX}${user?.id ?? 'guest'}`;
  const guestDraftKey = `${DRAFT_PREFIX}guest`;
  const [loadingSubmission, setLoadingSubmission] = useState(null);
  const accountIdentity = useRef({ id: user?.id ?? null, generation: 0 });
  const activeSubmission = useRef(null);
  const submissionSequence = useRef(0);
  const accountId = user?.id ?? null;
  if (accountIdentity.current.id !== accountId) {
    accountIdentity.current = { id: accountId, generation: accountIdentity.current.generation + 1 };
  }
  const loading = loadingSubmission?.identity === accountIdentity.current && activeSubmission.current === loadingSubmission;
  const [formApi, setFormApi] = useState(null);
  const [draftWarning, setDraftWarning] = useState(false);
  const [groups, setGroups] = useState([{ ...EMPTY_GROUP }]);
  const previousDraft = useRef(null);
  const activeDraftKey = useRef(null);
  const activeDraftSourceKey = useRef(null);
  const restoringDraft = useRef(false);

  useEffect(() => {
    if (!formApi || activeDraftKey.current === draftKey) return;
    let restoredDraft = readDraft(draftKey);
    let draftSourceKey = draftKey;
    if (!restoredDraft && draftKey !== guestDraftKey) {
      const guestDraft = readDraft(guestDraftKey);
      if (guestDraft && !guestDraft.containsCredential) {
        try {
          globalThis.localStorage.setItem(draftKey, JSON.stringify({ values: guestDraft.values, groups: guestDraft.groups }));
          restoredDraft = guestDraft;
          draftSourceKey = draftKey;
          globalThis.localStorage.removeItem(guestDraftKey);
        } catch (_) {
          restoredDraft = guestDraft;
          draftSourceKey = guestDraftKey;
        }
      }
      if (!restoredDraft && activeDraftKey.current === null) {
        restoredDraft = guestDraft;
        draftSourceKey = guestDraftKey;
      }
      if (!restoredDraft && activeDraftKey.current === guestDraftKey && previousDraft.current?.containsCredential) {
        restoredDraft = previousDraft.current;
        draftSourceKey = guestDraftKey;
      }
    }
    activeDraftKey.current = draftKey;
    activeDraftSourceKey.current = restoredDraft ? draftSourceKey : draftKey;
    restoringDraft.current = true;
    formApi.setValues(restoredDraft?.values || EMPTY_VALUES);
    restoringDraft.current = false;
    setDraftWarning(Boolean(restoredDraft?.containsCredential));
    setGroups(restoredDraft?.groups || [{ ...EMPTY_GROUP }]);
    previousDraft.current = restoredDraft && draftSourceKey === guestDraftKey ? restoredDraft : null;
  }, [draftKey, formApi, guestDraftKey]);

  const saveDraft = (values, nextGroups = groups) => {
    if (activeDraftKey.current !== draftKey || restoringDraft.current) return;
    try {
      const draftValues = Object.fromEntries(Object.keys(EMPTY_VALUES).map((field) => [
        field, typeof values?.[field] === 'string' ? values[field] : EMPTY_VALUES[field],
      ]));
      const sanitized = sanitizeSupplierDraft({ values: draftValues, groups: nextGroups });
      setDraftWarning((current) => current || sanitized.containsCredential);
      globalThis.localStorage.setItem(draftKey, JSON.stringify(sanitized.value));
    } catch (_) { /* Browser storage is optional. */ }
  };

  const addGroup = () => {
    if (groups.length < SUPPLIER_MAX_GROUPS) {
      const nextGroups = [...groups, { ...EMPTY_GROUP }];
      setGroups(nextGroups);
      saveDraft(formApi?.getValues() || EMPTY_VALUES, nextGroups);
    }
  };

  const removeGroup = (index) => {
    if (groups.length > 1) {
      const nextGroups = groups.filter((_, i) => i !== index);
      setGroups(nextGroups);
      saveDraft(formApi?.getValues() || EMPTY_VALUES, nextGroups);
    }
  };

  const updateGroup = (index, field, value) => {
    const updated = [...groups];
    updated[index] = { ...updated[index], [field]: value };
    setGroups(updated);
    saveDraft(formApi?.getValues() || EMPTY_VALUES, updated);
  };

  const handleSubmit = async (values) => {
    if (loading) return;
    if (!user?.token) {
      saveDraft(values);
      window.location.assign(`/login?redirect=${encodeURIComponent('/console/supplier-applications')}`);
      return;
    }
    const submittedAccountId = user?.id ?? null;
    const submittedDraftKey = `${DRAFT_PREFIX}${submittedAccountId ?? 'guest'}`;
    const submittedSourceKey = activeDraftKey.current === submittedDraftKey
      ? activeDraftSourceKey.current || submittedDraftKey
      : submittedDraftKey;
    const submittedIdentity = accountIdentity.current;
    const submission = { id: ++submissionSequence.current, identity: submittedIdentity };
    const submittedKeys = [...new Set([submittedDraftKey, submittedSourceKey])];
    const submittedDraftSnapshots = submittedKeys.map((key) => {
      try { return [key, globalThis.localStorage.getItem(key)]; } catch (_) { return [key, null]; }
    });
    const isCurrentSubmission = () => (
      activeSubmission.current === submission && accountIdentity.current === submittedIdentity
    );
    activeSubmission.current = submission;
    setLoadingSubmission(submission);
    try {
      // Build payload with numeric ratios
      const payload = {
        site_name: values.site_name?.trim() || '',
        site_url: values.site_url?.trim() || '',
        contact_type: values.contact_type || 'wechat',
        contact: values.contact?.trim() || '',
        remark: values.remark?.trim() || '',
        groups: groups.map((g) => ({
          group_name: g.group_name?.trim() || '',
          platform: g.platform || 'openai',
          ratio: parseRatio(g.ratio) || 1,
          models: Array.isArray(g.models) ? g.models : [],
          description: g.description?.trim() || '',
        })),
      };

      const res = await API.post('/api/supplier-applications', payload);
      const data = res.data;
      if (data.success) {
        for (const [key, submittedValue] of submittedDraftSnapshots) {
          try {
            if (globalThis.localStorage.getItem(key) === submittedValue) {
              globalThis.localStorage.removeItem(key);
            }
          } catch (_) { /* Browser storage is optional. */ }
        }
        if (isCurrentSubmission()) {
          showSuccess(t('Application submitted.'));
          restoringDraft.current = true;
          formApi?.reset(Object.keys(EMPTY_VALUES));
          restoringDraft.current = false;
          setGroups([{ ...EMPTY_GROUP }]);
        }
      } else if (isCurrentSubmission()) {
        showError(data.message || t('Could not submit the application.'));
      }
    } catch (error) {
      if (isCurrentSubmission()) {
        if (error.response?.data?.message) {
          showError(error.response.data.message);
        } else {
          showError(t('Could not submit the application.'));
        }
      }
    } finally {
      if (activeSubmission.current === submission) {
        activeSubmission.current = null;
        if (accountIdentity.current === submittedIdentity) setLoadingSubmission(null);
      }
    }
  };

  const validateSiteUrl = (rule, value) => {
    const val = String(value || '').trim();
    if (!val) return true;
    if (val.length > 500) {
      return t('Site URL must be 500 characters or fewer.');
    }
    if (!isValidUrl(val)) {
      return t('Enter a valid http:// or https:// address.');
    }
    return true;
  };

  const validateRatio = (rule, value) => {
    const val = String(value || '').trim();
    if (!val) return t('Enter a ratio.');
    if (parseRatio(val) === null) {
      return t('Ratio must be between 0.0001 and 1000 with at most 4 decimals.');
    }
    return true;
  };

  return (
    <div className='p-4'>
      <Banner
        type='warning'
        icon={<IconAlertCircle />}
        description={t('Do not enter API keys here')}
        className='mb-4'
      />
      {draftWarning && (
        <Banner
          type='warning'
          icon={<IconAlertCircle />}
          description={t('Values that look like credentials are omitted from browser drafts. They remain in this form, but detection is limited; do not enter API keys or other secrets.')}
          className='mb-4'
        />
      )}

      <Form
        initValues={EMPTY_VALUES}
        getFormApi={(api) => setFormApi(api)}
        onValueChange={(values) => saveDraft(values)}
        onSubmit={handleSubmit}
        labelPosition='top'
        disabled={loading}
      >
        <div className='mb-6'>
          <Text strong className='text-base'>
            {t('Site information')}
          </Text>
        </div>

        <div className='grid grid-cols-1 md:grid-cols-2 gap-4 mb-4'>
          <Form.Input
            field='site_name'
            label={t('Site name')}
            rules={[
              { required: true, message: t('Enter a site name.') },
              {
                validator: (rule, value) => {
                  const val = String(value || '').trim();
                  if ([...val].length > 100) {
                    return t('Site name must be 100 characters or fewer.');
                  }
                  return true;
                },
              },
            ]}
          />
          <Form.Input
            field='site_url'
            label={t('Site URL')}
            placeholder='https://example.com'
            rules={[{ validator: validateSiteUrl }]}
          />
        </div>

        <div className='grid grid-cols-1 md:grid-cols-2 gap-4 mb-4'>
          <Form.Select
            field='contact_type'
            label={t('Contact type')}
            initValue='wechat'
            optionList={contactTypes.map((ct) => ({ value: ct.value, label: t(ct.label) }))}
          />
          <Form.Input
            field='contact'
            label={t('Contact')}
            rules={[
              { required: true, message: t('Enter your contact details.') },
              {
                validator: (rule, value) => {
                  const val = String(value || '').trim();
                  if ([...val].length > 200) {
                    return t('Contact must be 200 characters or fewer.');
                  }
                  return true;
                },
              },
            ]}
          />
        </div>

        <Form.TextArea
          field='remark'
          label={t('Remarks')}
          placeholder={t('Top-up ratio, settlement method, and any other cooperation terms.')}
          rows={3}
          maxLength={1000}
          showClear
        />

        <div className='mt-6 mb-4'>
          <div className='flex items-center justify-between'>
            <Text strong className='text-base'>
              {t('Groups you can supply')}
            </Text>
            <Text type='tertiary'>
              {groups.length} / {SUPPLIER_MAX_GROUPS} {t('groups')}
            </Text>
          </div>
        </div>

        {groups.map((group, index) => (
          <Card
            key={index}
            className='mb-4'
            title={
              <div className='flex items-center justify-between'>
                <span>
                  {t('Group {{index}}', { index: index + 1 })}
                </span>
                <Button
                  type='danger'
                  theme='borderless'
                  icon={<IconDeleteStroked />}
                  size='small'
                  onClick={() => removeGroup(index)}
                  disabled={groups.length === 1}
                  aria-label={t('Remove group {{index}}', { index: index + 1 })}
                />
              </div>
            }
          >
            <div className='grid grid-cols-1 md:grid-cols-2 gap-4 mb-3'>
              <div>
                <label className='block mb-1 text-sm font-medium'>
                  {t('Group name')} <span className='text-red-500'>*</span>
                </label>
                <Input
                  value={group.group_name}
                  onChange={(val) => updateGroup(index, 'group_name', val)}
                  placeholder={t('Enter a group name.')}
                  maxLength={64}
                />
              </div>
              <div>
                <label className='block mb-1 text-sm font-medium'>{t('Platform')}</label>
                <Select
                  value={group.platform}
                  onChange={(val) => updateGroup(index, 'platform', val)}
                  optionList={platforms.map((p) => ({ value: p.value, label: t(p.label) }))}
                  style={{ width: '100%' }}
                />
              </div>
            </div>

            <div className='mb-3'>
              <label className='block mb-1 text-sm font-medium'>
                {t('Ratio')} <span className='text-red-500'>*</span>
              </label>
              <Input
                value={group.ratio}
                onChange={(val) => updateGroup(index, 'ratio', val)}
                placeholder='1.0'
              />
              <div className='text-xs text-gray-500 mt-1'>
                {t(
                  'Enter each ratio exactly as your own site defines it. It is saved as entered and is not converted to this platform billing ratios.'
                )}
              </div>
            </div>

            <div className='mb-3'>
              <label className='block mb-1 text-sm font-medium'>{t('Main models')}</label>
              <TagInput
                value={group.models}
                onChange={(val) => updateGroup(index, 'models', val)}
                placeholder={t('Type a model name and press Enter')}
                maxLength={SUPPLIER_MAX_MODELS}
                showClear
                allowDuplicates={false}
              />
            </div>

            <div>
              <label className='block mb-1 text-sm font-medium'>{t('Notes')}</label>
              <TextArea
                value={group.description}
                onChange={(val) => updateGroup(index, 'description', val)}
                placeholder={t(
                  'For example: genuine upstream or not, can be re-exposed, injection, distillation, concurrency limit.'
                )}
                rows={2}
                maxLength={500}
                showClear
              />
            </div>
          </Card>
        ))}

        <Button
          icon={<IconPlus />}
          onClick={addGroup}
          disabled={groups.length >= SUPPLIER_MAX_GROUPS}
          block
          className='mb-4'
        >
          {t('Add group')}
        </Button>

        <Button
          htmlType='submit'
          type='primary'
          theme='solid'
          block
          loading={loading}
          size='large'
          onClick={(event) => {
            if (user?.token) return
            event.preventDefault()
            event.stopPropagation()
            saveDraft(
              formApi?.getValues() || EMPTY_VALUES,
              groups
            )
            window.location.assign(`/login?redirect=${encodeURIComponent('/console/supplier-applications')}`)
          }}
        >
          {loading ? t('Submitting...') : t('Submit application')}
        </Button>
      </Form>
    </div>
  );
};

export default SupplierApplicationForm;

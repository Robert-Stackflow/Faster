<script lang="ts" setup>
import PreferenceRow from './PreferenceRow.vue';
/** Site rules management section. */
import { ref, computed } from 'vue';
import { createElement as el } from 'react';
import { Input, Select, Button, IconButton, Badge } from '@robert-stackflow/oneui';
import { Trash2, Plus } from 'lucide-react';
import OneControl from '@/shared/components/OneControl.vue';
import type { SiteRule } from '@/lib/schema';
import { normalizeSitePattern } from '@/lib/site-rules';

defineProps<{
  rules: SiteRule[];
}>();

const emit = defineEmits<{
  add: [rule: Omit<SiteRule, 'id'>];
  remove: [id: string];
}>();

import { useI18n } from '@/shared/i18n/engine';

const { t: i18n } = useI18n();

const newPattern = ref('');
const normalizedPattern = computed(() => normalizeSitePattern(newPattern.value));
const newAction = ref<SiteRule['action']>('always-intercept');

const actionOptions = computed(() => [
  { label: i18n('options_rule_always_intercept', 'Always Intercept'), value: 'always-intercept' },
  { label: i18n('options_rule_always_skip', 'Always Skip'), value: 'always-skip' },
  { label: i18n('options_rule_use_global', 'Use Global'), value: 'use-global' },
]);

const ACTION_TYPE_MAP: Record<SiteRule['action'], 'success' | 'danger' | 'neutral'> = {
  'always-intercept': 'success',
  'always-skip': 'danger',
  'use-global': 'neutral',
};

function actionLabel(action: SiteRule['action']): string {
  const map: Record<SiteRule['action'], [key: string, fallback: string]> = {
    'always-intercept': ['options_rule_always_intercept', 'Always Intercept'],
    'always-skip': ['options_rule_always_skip', 'Always Skip'],
    'use-global': ['options_rule_use_global', 'Use Global'],
  };
  const [key, fallback] = map[action];
  return i18n(key, fallback);
}

function handleAdd(): void {
  if (!normalizedPattern.value) return;
  emit('add', { pattern: normalizedPattern.value, action: newAction.value });
  newPattern.value = '';
}
</script>

<template>
  <div>
    <PreferenceRow
      v-for="rule in rules"
      :key="rule.id"
      :title="rule.pattern"
      :render="
        () =>
          el(
            'div',
            { className: 'connector-actions' },
            el(Badge, { tone: ACTION_TYPE_MAP[rule.action], children: actionLabel(rule.action) }),
            el(IconButton, {
              size: 'small',
              label: i18n('media_settings_remove') + ' · ' + rule.pattern,
              onClick: () => emit('remove', rule.id),
              children: el(Trash2, { size: 15 }),
            }),
          )
      "
    />
    <PreferenceRow
      :title="i18n('media_settings_pattern')"
      control-id="site-pattern"
      width="240px"
      :render="
        () =>
          el(Input, {
            id: 'site-pattern',
            value: newPattern,
            placeholder: '*.github.com',
            'aria-invalid': !!newPattern && !normalizedPattern,
            onChange: (event) => (newPattern = event.currentTarget.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter') handleAdd();
            },
          })
      "
    />
    <PreferenceRow
      :title="i18n('media_settings_action')"
      control-id="site-action"
      width="200px"
      :render="
        () =>
          el(Select, {
            id: 'site-action',
            value: newAction,
            label: i18n('media_settings_action'),
            options: actionOptions,
            onChange: (value) => (newAction = value as SiteRule['action']),
          })
      "
    />
    <OneControl
      class="site-rule-submit"
      :render="
        () =>
          el(
            Button,
            { size: 'small', variant: 'primary', disabled: !normalizedPattern, onClick: handleAdd },
            el(Plus, { size: 14 }),
            i18n('options_add_rule'),
          )
      "
    />
  </div>
</template>
<style scoped>
.site-rule-submit {
  display: flex;
  justify-content: flex-end;
  padding: 8px 0 12px;
}
</style>

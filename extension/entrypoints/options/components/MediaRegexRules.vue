<script setup lang="ts">
import OneControl from '@/shared/components/OneControl.vue';
import { createElement as el } from 'react';
import { Dialog } from '@robert-stackflow/oneui';
import { textField, choiceField, numberField } from './ruleEditor';
import RuleList from './RuleList.vue';
import { computed, ref, watch } from 'vue';
import { MediaRegexRuleSchema, type MediaRegexRule } from '@/lib/schema';
import { testMediaRegex } from '@/lib/media/rules';
import { jsonClone } from '@/shared/json';
import { useI18n } from '@/shared/i18n/engine';
const props = defineProps<{ value: MediaRegexRule[] }>();
const emit = defineEmits<{ 'update:value': [value: MediaRegexRule[]] }>();
const { t } = useI18n();
const editor = ref<MediaRegexRule>();
const error = ref(false);
const testUrl = ref('');
const result = computed(() => {
  if (!editor.value || !testUrl.value) return '';
  const parsed = MediaRegexRuleSchema.safeParse(editor.value);
  if (!parsed.success) return t('media_settings_invalid_rule');
  try {
    const match = testMediaRegex(parsed.data, testUrl.value);
    return match
      ? match.action === 'ignore'
        ? t('media_settings_ignore')
        : match.url
      : t('media_settings_no_match');
  } catch {
    return t('media_settings_invalid_rule');
  }
});
function open(rule?: MediaRegexRule) {
  editor.value = rule
    ? jsonClone(rule)
    : {
        id: window.crypto.randomUUID(),
        pattern: '',
        flags: 'i',
        action: 'capture',
        kind: 'file',
        captureGroup: 0,
        enabled: true,
      };
  error.value = false;
}
function persistRule() {
  const parsed = MediaRegexRuleSchema.safeParse(editor.value);
  if (
    !parsed.success ||
    (props.value.length >= 100 && !props.value.some((rule) => rule.id === editor.value?.id))
  ) {
    error.value = true;
    return;
  }
  try {
    new RegExp(parsed.data.pattern, parsed.data.flags);
  } catch {
    error.value = true;
    return;
  }
  const next = props.value.slice();
  const index = next.findIndex((item) => item.id === parsed.data.id);
  if (index < 0) next.push(parsed.data);
  else next[index] = parsed.data;
  emit('update:value', next);
  error.value = false;
}
watch(
  editor,
  (next, previous) => {
    if (next && next === previous) persistRule();
  },
  { deep: true, flush: 'sync' },
);
const items = computed(() =>
  props.value.map((row) => ({
    id: row.id,
    title: row.pattern,
    enabled: row.enabled,
    kind: t('media_settings_' + row.action),
  })),
);
function renderEditor() {
  const rule = editor.value;
  if (!rule) return null;
  const validation = error.value
    ? el('p', { role: 'alert', className: 'field-error' }, t('media_settings_invalid_rule'))
    : null;
  return el(Dialog, {
    open: true,
    title: t('media_settings_regex'),
    size: 'medium',
    onClose: () => (editor.value = undefined),
    children: el(
      'div',
      { className: 'rule-editor-fields' },
      validation,
      textField(
        'regex-pattern',
        t('media_settings_pattern'),
        rule.pattern,
        '\\.m3u8(?:\\?|$)',
        (v) => (rule.pattern = v),
      ),
      textField('regex-flags', t('media_settings_flags'), rule.flags, 'i', (v) => (rule.flags = v)),
      choiceField(
        'regex-action',
        t('media_settings_action'),
        rule.action,
        ['capture', 'ignore'] as const,
        (v) => t('media_settings_' + v),
        (v) => (rule.action = v),
      ),
      rule.action === 'capture' &&
        choiceField(
          'regex-kind',
          t('resources_type'),
          rule.kind,
          ['hls', 'dash', 'file', 'fragment', 'subtitle', 'image', 'json'] as const,
          (v) => (['hls', 'dash', 'json'].includes(v) ? v.toUpperCase() : t('resources_kind_' + v)),
          (v) => (rule.kind = v),
        ),
      rule.action === 'capture' &&
        numberField(
          'capture-group',
          t('media_settings_group'),
          rule.captureGroup,
          0,
          32,
          (v) => (rule.captureGroup = v),
        ),
      textField(
        'regex-test',
        t('media_settings_test_url'),
        testUrl.value,
        'https://example.com/video',
        (v) => (testUrl.value = v),
      ),
      result.value && el('output', { className: 'regex-result' }, result.value),
    ),
  });
}
</script>
<template>
  <div class="regex-rules">
    <p class="settings-hint">{{ t('media_settings_regex_hint') }}</p>
    <RuleList
      :items="items"
      :name="t('media_settings_pattern')"
      :can-add="value.length < 100"
      @add="open()"
      @edit="(id) => open(value.find((item) => item.id === id))"
      @toggle="
        (id, enabled) =>
          emit(
            'update:value',
            value.map((item) => (item.id === id ? { ...item, enabled } : item)),
          )
      "
      @remove="
        (id) =>
          emit(
            'update:value',
            value.filter((item) => item.id !== id),
          )
      "
    />
    <OneControl v-if="editor" :render="renderEditor" />
  </div>
</template>
<style scoped>
.regex-rules {
  display: grid;
  gap: 16px;
}
</style>

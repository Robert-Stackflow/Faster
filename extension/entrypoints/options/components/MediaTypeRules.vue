<script setup lang="ts">
import OneControl from '@/shared/components/OneControl.vue';
import { createElement as el } from 'react';
import { Dialog } from '@robert-stackflow/oneui';
import { textField, choiceField, numberField } from './ruleEditor';
import RuleList from './RuleList.vue';
import { computed, ref, watch } from 'vue';
import { MediaTypeRuleSchema, type MediaTypeRule } from '@/lib/schema';
import { jsonClone } from '@/shared/json';
import { useI18n } from '@/shared/i18n/engine';
const props = defineProps<{ value: MediaTypeRule[]; mime?: boolean }>();
const emit = defineEmits<{ 'update:value': [value: MediaTypeRule[]] }>();
const { t } = useI18n();
const editor = ref<MediaTypeRule>();
const original = ref<string>();
const error = ref(false);
const kinds = ['hls', 'dash', 'file', 'fragment', 'subtitle', 'image', 'json'] as const;
const kindLabel = (value: string) =>
  ['hls', 'dash', 'json'].includes(value) ? value.toUpperCase() : t(`resources_kind_${value}`);
function open(row?: MediaTypeRule) {
  original.value = row?.value;
  editor.value = row
    ? jsonClone(row)
    : { ...MediaTypeRuleSchema.parse({ value: 'new', kind: 'file', enabled: true }), value: '' };
  error.value = false;
}
function persistRule() {
  if (!editor.value) return;
  const parsed = MediaTypeRuleSchema.safeParse(editor.value);
  const pattern = props.mime
    ? /^[a-z0-9!#$&^_.+-]+\/(?:[a-z0-9!#$&^_.+-]+|\*)$/
    : /^[a-z0-9][a-z0-9_+-]*$/;
  if (
    (!original.value && props.value.length >= (props.mime ? 100 : 200)) ||
    !parsed.success ||
    !pattern.test(parsed.data.value) ||
    props.value.some((row) => row.value === parsed.data.value && row.value !== original.value) ||
    (parsed.data.size.operator === 'between' && parsed.data.size.upper < parsed.data.size.value)
  ) {
    error.value = true;
    return;
  }
  const next = props.value.filter((row) => row.value !== original.value);
  const index = props.value.findIndex((row) => row.value === original.value);
  next.splice(index < 0 ? next.length : index, 0, parsed.data);
  emit('update:value', next);
  error.value = false;
  original.value = parsed.data.value;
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
    id: row.value,
    title: row.value,
    enabled: row.enabled,
    kind: kindLabel(row.kind),
    condition:
      row.size.operator === 'any'
        ? t('media_settings_any_size')
        : (row.size.operator === 'between'
            ? row.size.value + '–' + row.size.upper
            : row.size.operator + ' ' + row.size.value) +
          ' ' +
          row.size.unit,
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
    title: t('media_settings_edit'),
    size: 'medium',
    onClose: () => (editor.value = undefined),
    children: el(
      'div',
      { className: 'rule-editor-fields' },
      validation,
      textField(
        'type-value',
        props.mime ? 'MIME' : t('options_file_extension_list_label'),
        rule.value,
        props.mime ? 'video/*' : 'mp4',
        (v) => (rule.value = v),
      ),
      choiceField(
        'type-kind',
        t('resources_type'),
        rule.kind,
        kinds,
        kindLabel,
        (v) => (rule.kind = v),
      ),
      choiceField(
        'size-condition',
        t('resources_size'),
        rule.size.operator,
        ['any', '>', '>=', '<', '<=', '=', '!=', 'between'] as const,
        (v) =>
          v === 'any'
            ? t('media_settings_any_size')
            : v === 'between'
              ? t('media_settings_between')
              : v,
        (v) => (rule.size.operator = v),
      ),
      rule.size.operator !== 'any' &&
        numberField(
          'size-min',
          t('resources_size'),
          rule.size.value,
          0,
          undefined,
          (v) => (rule.size.value = v),
        ),
      rule.size.operator === 'between' &&
        numberField(
          'size-max',
          t('media_settings_upper'),
          rule.size.upper,
          rule.size.value,
          undefined,
          (v) => (rule.size.upper = v),
        ),
      rule.size.operator !== 'any' &&
        choiceField(
          'size-unit',
          t('resources_size') + ' (B / KB / MB / GB)',
          rule.size.unit,
          ['B', 'KB', 'MB', 'GB'] as const,
          (v) => v,
          (v) => (rule.size.unit = v),
        ),
    ),
  });
}
</script>
<template>
  <div class="media-type-rules">
    <RuleList
      :items="items"
      :name="mime ? 'MIME' : t('options_file_extension_list_label')"
      :can-add="value.length < (mime ? 100 : 200)"
      has-condition
      @add="open()"
      @edit="(id) => open(value.find((item) => item.value === id))"
      @toggle="
        (id, enabled) =>
          emit(
            'update:value',
            value.map((item) => (item.value === id ? { ...item, enabled } : item)),
          )
      "
      @remove="
        (id) =>
          emit(
            'update:value',
            value.filter((item) => item.value !== id),
          )
      "
    />
    <OneControl v-if="editor" :render="renderEditor" />
  </div>
</template>
<style scoped>
.media-type-rules {
  display: grid;
  gap: 16px;
}
</style>

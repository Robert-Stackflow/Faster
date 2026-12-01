<script setup lang="ts">
import { createElement as el } from 'react';
import PreferenceRow from './PreferenceRow.vue';
import { Segmented } from '@robert-stackflow/oneui';
import { useI18n } from '@/shared/i18n/engine';
defineProps<{ theme: string }>();
const emit = defineEmits<{ 'update:theme': [value: string] }>();
const { t } = useI18n();
</script>
<template>
  <PreferenceRow
    :title="t('options_section_appearance')"
    :render="
      () =>
        el(Segmented, {
          label: t('options_section_appearance'),
          value: theme,
          options: ['system', 'light', 'dark'].map((value) => ({
            value,
            label: t('options_theme_' + value),
          })),
          onChange: (value) => emit('update:theme', value),
        })
    "
  />
</template>

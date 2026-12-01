<script lang="ts" setup>
/** Language selector section for the Options page. */
import { computed } from 'vue';
import { createElement as el } from 'react';
import PreferenceRow from './PreferenceRow.vue';
import { Combobox } from '@robert-stackflow/oneui';
import { useI18n } from '@/shared/i18n/engine';
import { SUPPORTED_LOCALES, type LocaleEntry } from '@/shared/i18n/locales';

const { t, tEn, effectiveLocale } = useI18n();

defineProps<{
  locale: string;
}>();

const emit = defineEmits<{
  'update:locale': [value: string];
}>();

// ─── Bilingual helper ──────────────────────────────────
// Composes "native / english" — skips duplication when native === english.
function bilingual(key: string, enFallback: string): string {
  const native = t(key, enFallback);
  const en = tEn(key, enFallback);
  return native === en ? native : `${native} / ${en}`;
}

// ─── Locale display ────────────────────────────────────
// Each locale: "endonym / exonym" (e.g. "中文 / Chinese")
// English doesn't need duplication: just "English"
function displayLabel(entry: LocaleEntry): string {
  if (entry.endonym === entry.exonym) return entry.endonym;
  return `${entry.endonym} / ${entry.exonym}`;
}

// Sort SUPPORTED_LOCALES alphabetically by English exonym
const sortedLocales = computed(() =>
  [...SUPPORTED_LOCALES].sort((a, b) => a.exonym.localeCompare(b.exonym)),
);
</script>
<template>
  <PreferenceRow
    :title="bilingual('options_section_language', 'Language')"
    :render="
      () =>
        el(Combobox, {
          mode: 'input',
          label: bilingual('options_section_language', 'Language'),
          value: locale,
          allowCustomValue: false,
          options: [
            { value: 'auto', label: t('options_locale_auto', 'Auto') + ' · ' + effectiveLocale },
            ...sortedLocales.map((l) => ({ value: l.id, label: displayLabel(l) })),
          ],
          onChange: (value) => emit('update:locale', value),
        })
    "
  />
</template>

<script setup lang="ts">
import { onMounted, onUnmounted, provide } from 'vue';
import { browser } from 'wxt/browser';
import { NConfigProvider } from 'naive-ui';
import { createI18n, I18N_KEY, useNaiveLocale } from '@/shared/i18n/engine';
import { useAppTheme } from '@/shared/theme';
import OneControl from '@/shared/components/OneControl.vue';
import { provideExtensionToasts } from '@/shared/toasts';
import { parseUiPrefs, type UiPrefs } from '@/lib/schema';
import MediaPanel from '../popup/components/MediaPanel.vue';

const props = defineProps<{ prefs: UiPrefs }>();
const i18n = createI18n(props.prefs.locale, { localeApi: browser.i18n });
provide(I18N_KEY, i18n);
const { naiveLocale, naiveDateLocale } = useNaiveLocale(i18n.effectiveLocale);
const theme = useAppTheme();
const { renderToasts } = provideExtensionToasts();

function configure(value: unknown) {
  const prefs = parseUiPrefs(value);
  i18n.setLocale(prefs.locale);
  theme.setMode(prefs.theme);
  document.documentElement.lang = i18n.effectiveLocale.value.replace('_', '-');
  document.documentElement.dir = ['ar', 'fa'].includes(i18n.effectiveLocale.value) ? 'rtl' : 'ltr';
}
const changed: Parameters<typeof browser.storage.local.onChanged.addListener>[0] = (changes) => {
  if (changes.uiPrefs) configure(changes.uiPrefs.newValue);
};
configure(props.prefs);
onMounted(() => {
  browser.storage.local.onChanged.addListener(changed);
});
onUnmounted(() => {
  browser.storage.local.onChanged.removeListener(changed);
});
</script>

<template>
  <NConfigProvider
    :theme="theme.naiveTheme.value"
    :theme-overrides="theme.themeOverrides.value"
    :locale="naiveLocale"
    :date-locale="naiveDateLocale"
  >
    <OneControl :render="renderToasts" />
    <main class="media-sidebar"><MediaPanel expanded /></main>
  </NConfigProvider>
</template>

<style scoped>
.media-sidebar {
  min-width: 0;
  min-height: 100dvh;
  background: var(--surface);
}
</style>

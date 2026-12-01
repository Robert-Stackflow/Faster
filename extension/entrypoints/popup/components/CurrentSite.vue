<script setup lang="ts">
/** Current-site download policy, backed by the existing ordered rules. */
import { computed, onMounted, ref } from 'vue';
import { browser } from 'wxt/browser';
import { createElement as el } from 'react';
import { Menu } from '@robert-stackflow/oneui';
import { Ellipsis, Globe, Settings2 } from 'lucide-react';
import PageResources from './PageResources.vue';
import OneControl from '@/shared/components/OneControl.vue';
import { loadSnapshot, saveSiteRules } from '@/lib/storage';
import { matchSiteRule } from '@/lib/site-rules';
import { useI18n } from '@/shared/i18n/engine';

const { t } = useI18n();
const emit = defineEmits<{ settings: [] }>();
const host = ref('');
const tabId = ref<number>();
const collecting = ref(false);
const excluded = ref(false);
const busy = ref(false);
const error = ref('');
const label = computed(() => t(excluded.value ? 'popup_site_allow' : 'popup_site_exclude'));

onMounted(async () => {
  try {
    const [tab] = await browser.tabs.query({ active: true, currentWindow: true });
    if (!tab?.url) return;
    const url = new URL(tab.url);
    if (!['http:', 'https:'].includes(url.protocol)) return;
    host.value = url.hostname;
    tabId.value = tab.id;
    excluded.value = matchSiteRule((await loadSnapshot()).siteRules, [url.href]) === 'always-skip';
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  }
});

async function toggle() {
  busy.value = true;
  error.value = '';
  try {
    await navigator.locks.request('site-rules', async () => {
      const { siteRules } = await loadSnapshot();
      const id = `current-site:${host.value}`;
      await saveSiteRules([
        { id, pattern: host.value, action: excluded.value ? 'always-intercept' : 'always-skip' },
        ...siteRules.filter((rule) => rule.id !== id),
      ]);
    });
    excluded.value = !excluded.value;
  } catch (cause) {
    error.value = cause instanceof Error ? cause.message : String(cause);
  } finally {
    busy.value = false;
  }
}
</script>

<template>
  <OneControl
    :render="
      () =>
        el(Menu, {
          label: t('media_settings_action'),
          iconOnly: true,
          variant: 'ghost',
          trigger: el(Ellipsis, { size: 17 }),
          items: [
            {
              label: t('popup_action_settings'),
              icon: el(Settings2, { size: 15 }),
              action: () => emit('settings'),
            },
            ...(host
              ? [
                  {
                    label: t('page_resources'),
                    icon: el(Globe, { size: 15 }),
                    action: () => {
                      collecting = true;
                    },
                  },
                  {
                    label: label + ' · ' + host,
                    icon: el(Globe, { size: 15 }),
                    disabled: busy,
                    action: toggle,
                  },
                ]
              : []),
          ],
        })
    "
  />
  <PageResources v-if="collecting && tabId != null" :tab-id="tabId" @close="collecting = false" />
  <span v-if="error" role="alert">{{ error }}</span>
</template>

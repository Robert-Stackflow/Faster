<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { createElement as el } from 'react';
import { Button, Checkbox, Dialog, SearchField } from '@robert-stackflow/oneui';
import { browser } from 'wxt/browser';
import { DesktopApiClient } from '@/lib/api';
import { collectPageResources, type PageResource } from '@/lib/page-resources';
import { loadSnapshot } from '@/lib/storage';
import { useI18n } from '@/shared/i18n/engine';
import OneControl from '@/shared/components/OneControl.vue';

const props = defineProps<{ tabId: number }>();
const emit = defineEmits<{ close: [] }>();
const { t } = useI18n();
const records = ref<PageResource[]>([]);
const selected = ref(new Set<string>());
const query = ref('');
const limit = ref(50);
const busy = ref(true);
const error = ref('');
const replacement = ref<{ id: string; page: string }>();
const filtered = computed(() => {
  const term = query.value.trim().toLowerCase();
  return records.value.filter(({ name, kind, url }) =>
    [name, kind, url].some((v) => v.toLowerCase().includes(term)),
  );
});

onMounted(async () => {
  try {
    const [frame] = await browser.scripting.executeScript({
      target: { tabId: props.tabId },
      func: collectPageResources,
    });
    records.value = frame?.result ?? [];
    const page = (await browser.tabs.get(props.tabId)).url;
    if (page) {
      const { connection } = await loadSnapshot();
      // Older desktop versions still support the ordinary page batch.
      const id = await new DesktopApiClient(connection).findReplacement(page).catch(() => null);
      if (id) replacement.value = { id, page };
    }
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy.value = false;
  }
});

async function submit() {
  const links = [...selected.value];
  const [link] = links;
  if (busy.value || !link) return;
  busy.value = true;
  error.value = '';
  try {
    const { connection } = await loadSnapshot();
    const client = new DesktopApiClient(connection);
    if (replacement.value) {
      await client.sendReplacement(replacement.value.id, replacement.value.page, link);
    } else {
      await client.reviewLinks(links);
    }
    emit('close');
  } catch (failure) {
    error.value = failure instanceof Error ? failure.message : String(failure);
  } finally {
    busy.value = false;
  }
}

function select(urls: string[], checked: boolean) {
  const next = new Set(replacement.value && checked ? [] : selected.value);
  for (const url of urls) {
    if (checked) next.add(url);
    else next.delete(url);
  }
  selected.value = next;
}

function preview() {
  return el(Dialog, {
    title: t('page_resources'),
    open: true,
    size: 'medium',
    onClose: () => emit('close'),
    children: el(
      'div',
      { className: 'page-resources' },
      el(SearchField, {
        label: t('media_filter'),
        placeholder: t('media_filter'),
        value: query.value,
        onChange: (value: string) => {
          query.value = value;
          limit.value = 50;
        },
      }),
      !replacement.value &&
        el(Checkbox, {
          label: t('resources_select_all') + ' (' + filtered.value.length + ')',
          disabled: busy.value || !filtered.value.length,
          checked:
            !!filtered.value.length && filtered.value.every((r) => selected.value.has(r.url)),
          onChange: (on: boolean) =>
            select(
              filtered.value.map((r) => r.url),
              on,
            ),
        }),
      el(
        'div',
        { className: 'page-resources-list', 'aria-busy': busy.value },
        ...filtered.value.slice(0, limit.value).map((r) =>
          el(
            'div',
            { key: r.url, title: r.url },
            el(Checkbox, {
              label: r.name,
              checked: selected.value.has(r.url),
              onChange: (on: boolean) => select([r.url], on),
            }),
            el('small', null, r.url),
          ),
        ),
        filtered.value.length > limit.value &&
          el(
            Button,
            {
              onClick: () => {
                limit.value += 50;
              },
            },
            t('page_more'),
          ),
      ),
      error.value && el('span', { role: 'alert' }, error.value),
      el(
        Button,
        {
          variant: 'primary',
          disabled: busy.value || !selected.value.size,
          loading: busy.value,
          onClick: () => void submit(),
        },
        replacement.value
          ? t('page_send_replacement')
          : t('page_send') + ' (' + selected.value.size + ')',
      ),
    ),
  });
}
</script>
<template><OneControl :render="preview" /></template>
<style>
.page-resources,
.page-resources-list {
  display: grid;
  gap: 0.5rem;
  min-width: 0;
}
.page-resources-list {
  overflow: auto;
  max-height: 40vh;
}
.page-resources-list small {
  display: block;
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
</style>

<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watchEffect } from 'vue';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import { createElement, type ReactNode } from 'react';
import { UIProvider } from '@robert-stackflow/oneui';
import { useI18n } from '@/shared/i18n/engine';

// OneUI owns this subtree; Vue owns its lifetime and the surrounding extension state.
const props = defineProps<{ render: () => ReactNode }>();
const { effectiveLocale } = useI18n();
const host = ref<globalThis.HTMLDivElement>();
let dispose: (() => void) | undefined;
onMounted(() => {
  if (!host.value) return;
  const root = createRoot(host.value);
  let firstRender = true;
  const stop = watchEffect(() => {
    const locale = effectiveLocale.value.replace('_', '-');
    const view = createElement(UIProvider, {
      locale: locale.startsWith('zh') ? locale : 'en',
      children: props.render(),
    });
    if (firstRender) {
      firstRender = false;
      flushSync(() => root.render(view));
    } else {
      root.render(view);
    }
  });
  dispose = () => {
    stop();
    root.unmount();
  };
});
onBeforeUnmount(() => dispose?.());
</script>
<template><div ref="host" /></template>

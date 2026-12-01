<script setup lang="ts">
import { computed } from 'vue';
import { createElement as el } from 'react';
import { ArrowDown, ArrowUp } from 'lucide-react';
import OneControl from '@/shared/components/OneControl.vue';
import type { StatResponse } from '@/lib/api';
import { formatSpeed } from '@/lib/format';
import { useI18n } from '@/shared/i18n/engine';
const props = defineProps<{ stat: StatResponse; disabled: boolean }>();
const { t: i18n } = useI18n();
const count = (v: string) => Number(v) || 0;
const counts = computed(() => [
  { key: 'active', label: i18n('popup_stat_active', 'Active'), value: count(props.stat.numActive) },
  {
    key: 'waiting',
    label: i18n('popup_stat_waiting', 'Waiting'),
    value: count(props.stat.numWaiting),
  },
]);
</script>
<template>
  <section
    v-if="
      Number(stat.downloadSpeed) || Number(stat.uploadSpeed) || counts.some((item) => item.value)
    "
    :class="{ disabled }"
  >
    <div
      class="rates"
      v-if="Number(stat.downloadSpeed) || Number(stat.uploadSpeed) || Number(stat.numActive)"
    >
      <span
        ><OneControl :render="() => el(ArrowDown, { size: 14 })" />{{
          formatSpeed(stat.downloadSpeed)
        }}</span
      >
      <span
        ><OneControl :render="() => el(ArrowUp, { size: 14 })" />{{
          formatSpeed(stat.uploadSpeed)
        }}</span
      >
    </div>
    <span v-for="item in counts.filter((item) => item.value)" :key="item.key"
      >{{ item.label }} {{ item.value }}</span
    >
  </section>
</template>
<style scoped>
section,
.rates,
.rates span {
  display: flex;
  align-items: center;
  gap: 8px;
}
section {
  margin-inline: var(--popup-inset);
  padding: 12px 0 7px;
  flex-wrap: wrap;
  color: var(--muted);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
.rates {
  gap: 12px;
  margin-inline-end: auto;
  font-weight: 600;
  color: var(--fg);
}
.rates span {
  gap: 4px;
}
.rates :deep(svg) {
  display: block;
}
.disabled {
  opacity: 0.65;
}
</style>

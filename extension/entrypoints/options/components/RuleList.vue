<script setup lang="ts">
import { createElement as el } from 'react';
import OneControl from '@/shared/components/OneControl.vue';
import { useI18n } from '@/shared/i18n/engine';
import { RuleTable, type RuleItem } from './RuleTable';
defineProps<{ items: RuleItem[]; name: string; canAdd: boolean; hasCondition?: boolean }>();
const emit = defineEmits<{
  add: [];
  toggle: [id: string, value: boolean];
  edit: [id: string];
  remove: [id: string];
}>();
const { t } = useI18n();
</script>
<template>
  <OneControl
    :render="
      () =>
        el(RuleTable, {
          items,
          name,
          canAdd,
          hasCondition: !!hasCondition,
          t,
          add: () => emit('add'),
          edit: (id) => emit('edit', id),
          remove: (id) => emit('remove', id),
          toggle: (id, v) => emit('toggle', id, v),
        })
    "
  />
</template>

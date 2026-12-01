<script setup lang="ts">
import { createElement as el, type ReactNode } from 'react';
import { SettingRow } from '@robert-stackflow/oneui';
import OneControl from '@/shared/components/OneControl.vue';

const props = defineProps<{
  title: string;
  description?: string;
  controlId?: string;
  render: () => ReactNode;
  width?: string;
}>();
function row() {
  return el(SettingRow, {
    title: props.title,
    description: props.description,
    controlId: props.controlId,
    controlWidth: props.width,
    children: props.render(),
  });
}
</script>
<template><OneControl class="preference-row" :render="row" /></template>

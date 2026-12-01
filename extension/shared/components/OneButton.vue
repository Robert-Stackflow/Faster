<script setup lang="ts">
import { createElement as el, type MouseEvent as ReactMouseEvent } from 'react';
import { shallowRef, useAttrs } from 'vue';
import { Button, IconButton, Tooltip } from '@robert-stackflow/oneui';
import OneControl from './OneControl.vue';

defineOptions({ inheritAttrs: false });
const props = defineProps<{
  label?: string;
  iconOnly?: boolean;
  variant?: 'ghost' | 'secondary' | 'primary' | 'danger';
  loading?: boolean;
  disabled?: boolean;
  submit?: boolean;
  tooltip?: string;
}>();
const emit = defineEmits<{ click: [event: globalThis.MouseEvent] }>();
const attrs = useAttrs();
const mount = shallowRef<globalThis.HTMLSpanElement | null>(null);
const attach = (target: globalThis.HTMLSpanElement | null) => {
  mount.value = target;
};
function render() {
  const { class: className, style: _style, ...attributes } = attrs;
  const common = {
    ...attributes,
    className: typeof className === 'string' ? className : undefined,
    variant: props.variant,
    size: 'small' as const,
    loading: props.loading,
    disabled: props.disabled,
    type: props.submit ? ('submit' as const) : ('button' as const),
    onClick: (e: ReactMouseEvent<globalThis.HTMLButtonElement>) => emit('click', e.nativeEvent),
  };
  const content = el('span', { ref: attach, className: 'one-button-content' });
  const button = props.iconOnly
    ? el(IconButton, { ...common, label: props.label || '', children: content })
    : el(Button, { ...common, 'aria-label': props.label }, content);
  return props.tooltip ? el(Tooltip, { content: props.tooltip, children: button }) : button;
}
</script>
<template>
  <div class="one-button-host">
    <OneControl class="one-button-host" :render="render" />
    <Teleport v-if="mount" :to="mount"><slot name="icon" /><slot /></Teleport>
  </div>
</template>
<style>
.one-button-host {
  display: contents;
}
.one-button-content {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  justify-content: center;
  gap: 6px;
}
</style>

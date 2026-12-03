<script setup lang="ts">
import { createElement as el, type RefObject } from 'react';
import { Button, Popover, RadioGroup } from '@robert-stackflow/oneui';
import type { TaskRemovalAction } from '@/lib/api';
import OneControl from '@/shared/components/OneControl.vue';
import { useI18n } from '@/shared/i18n/engine';

const props = defineProps<{
  open: boolean;
  anchor: RefObject<globalThis.HTMLElement | null>;
  taskName: string | null;
  action: TaskRemovalAction;
  actions: readonly TaskRemovalAction[];
  busy: boolean;
}>();
const emit = defineEmits<{ close: []; confirm: []; 'update:action': [value: TaskRemovalAction] }>();
const { t } = useI18n();

function close() {
  if (!props.busy) emit('close');
}

const labels = {
  record: 'popup_remove_record',
  trash: 'popup_move_files_to_trash',
  permanent: 'popup_delete_files_permanent',
} as const;

function render() {
  const clear = props.taskName === null;
  const title = clear ? t('popup_clear_finished') : t('popup_remove_task');
  return el(Popover, {
    id: 'popup-task-removal',
    open: props.open,
    anchor: props.anchor,
    label: title,
    width: 280,
    align: 'end',
    onClose: close,
    children: el(
      'div',
      { className: 'popup-removal-detail' },
      clear ? el('p', null, t('popup_clear_finished_hint')) : el('strong', null, props.taskName),
      !clear &&
        el(RadioGroup, {
          label: title,
          orientation: 'vertical',
          value: props.action,
          options: props.actions.map((value) => ({ value, label: t(labels[value]) })),
          disabled: props.busy,
          onChange: (value) => {
            const selected = props.actions.find((action) => action === value);
            if (selected) emit('update:action', selected);
          },
        }),
      el(
        'div',
        { className: 'popup-removal-actions' },
        el(
          Button,
          {
            ...{ 'data-autofocus': '' },
            variant: 'secondary',
            size: 'small',
            disabled: props.busy,
            onClick: () => {
              close();
              props.anchor.current?.focus();
            },
          },
          t('media_cancel'),
        ),
        el(
          Button,
          { variant: 'danger', size: 'small', loading: props.busy, onClick: () => emit('confirm') },
          clear ? title : t(labels[props.action]),
        ),
      ),
    ),
  });
}
</script>

<template><OneControl :render="render" /></template>

<style>
.popup-removal-detail {
  display: grid;
  gap: 12px;
  padding: 12px;
  overflow-wrap: anywhere;
}
.popup-removal-detail p {
  margin: 0;
}
.popup-removal-detail fieldset {
  min-width: 0;
}
.popup-removal-actions {
  display: flex;
  justify-content: flex-end;
  flex-wrap: wrap;
  gap: 8px;
}
</style>

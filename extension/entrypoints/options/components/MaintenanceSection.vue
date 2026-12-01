<script lang="ts" setup>
import { computed, onUnmounted, ref, watch } from 'vue';
import { createElement as el } from 'react';
import OneControl from '@/shared/components/OneControl.vue';
import { MaintenanceView } from './MaintenanceView';
import {
  DIAGNOSTIC_EVENT_LIMIT_MAX,
  DIAGNOSTIC_EVENT_LIMIT_MIN,
  type DiagnosticEvent,
  type DiagnosticLevel,
} from '@/lib/schema';
import { useI18n } from '@/shared/i18n/engine';

const props = defineProps<{
  events: DiagnosticEvent[];
  maxDiagnosticEvents: number;
}>();

const emit = defineEmits<{
  exportSettings: [];
  importSettings: [file: globalThis.File];
  resetSettings: [];
  clearDiagnostics: [];
  exportDiagnostics: [];
  'update:maxDiagnosticEvents': [value: number];
}>();

const { effectiveLocale, t: i18n } = useI18n();
const fileInput = ref<globalThis.HTMLInputElement | null>(null);
const confirmingReset = ref(false);
const confirmingClearDiagnostics = ref(false);
const clearConfirmationSeconds = ref(0);
const levelFilter = ref<'all' | DiagnosticLevel>('all');
const codeFilter = ref<string | null>(null);
const diagnosticPage = ref(1);
let resetConfirmTimer: ReturnType<typeof setTimeout> | null = null;
let clearConfirmationTimer: ReturnType<typeof setInterval> | null = null;

const CLEAR_CONFIRMATION_SECONDS = 4;
const DIAGNOSTIC_PAGE_SIZE = 10;
const levelCounts = computed(() => ({
  all: props.events.length,
  error: props.events.filter((event) => event.level === 'error').length,
  warn: props.events.filter((event) => event.level === 'warn').length,
  info: props.events.filter((event) => event.level === 'info').length,
}));
const codeOptions = computed(() =>
  [...new Set(props.events.map((event) => event.code))]
    .sort()
    .map((code) => ({ label: code, value: code })),
);
const filteredEvents = computed(() =>
  props.events
    .filter((event) => levelFilter.value === 'all' || event.level === levelFilter.value)
    .filter((event) => codeFilter.value === null || event.code === codeFilter.value)
    .reverse(),
);

const levelOptions = computed<Array<{ value: 'all' | DiagnosticLevel; label: string }>>(() => [
  { value: 'all', label: i18n('options_diagnostics_filter_all', 'All') },
  { value: 'error', label: i18n('options_diagnostics_filter_error', 'Error') },
  { value: 'warn', label: i18n('options_diagnostics_filter_warning', 'Warning') },
  { value: 'info', label: i18n('options_diagnostics_filter_info', 'Info') },
]);
const diagnosticTimeFormatter = computed(
  () =>
    new Intl.DateTimeFormat(effectiveLocale.value.replace('_', '-'), {
      hour: 'numeric',
      minute: '2-digit',
      second: '2-digit',
    }),
);
const diagnosticDateTimeFormatter = computed(
  () =>
    new Intl.DateTimeFormat(effectiveLocale.value.replace('_', '-'), {
      dateStyle: 'short',
      timeStyle: 'medium',
    }),
);

watch([levelFilter, codeFilter], () => {
  diagnosticPage.value = 1;
});

watch(filteredEvents, (events) => {
  const pageCount = Math.max(1, Math.ceil(events.length / DIAGNOSTIC_PAGE_SIZE));
  diagnosticPage.value = Math.min(diagnosticPage.value, pageCount);
});

watch(
  () => props.events,
  (events) => {
    if (codeFilter.value && !events.some((event) => event.code === codeFilter.value)) {
      codeFilter.value = null;
    }
  },
);

function clearResetConfirmTimer(): void {
  if (resetConfirmTimer) {
    clearTimeout(resetConfirmTimer);
    resetConfirmTimer = null;
  }
}

function cancelClearDiagnosticsConfirmation(): void {
  if (clearConfirmationTimer) {
    clearInterval(clearConfirmationTimer);
    clearConfirmationTimer = null;
  }
  confirmingClearDiagnostics.value = false;
  clearConfirmationSeconds.value = 0;
}

function chooseBackupFile(): void {
  fileInput.value?.click();
}

function handleFileChange(event: globalThis.Event): void {
  const input = event.target as globalThis.HTMLInputElement;
  const file = input.files?.[0];
  input.value = '';
  if (file) emit('importSettings', file);
}

function handleResetClick(): void {
  if (confirmingReset.value) {
    clearResetConfirmTimer();
    confirmingReset.value = false;
    emit('resetSettings');
    return;
  }

  confirmingReset.value = true;
  resetConfirmTimer = setTimeout(() => {
    confirmingReset.value = false;
    resetConfirmTimer = null;
  }, 4000);
}

function handleClearDiagnosticsClick(): void {
  if (confirmingClearDiagnostics.value) {
    cancelClearDiagnosticsConfirmation();
    emit('clearDiagnostics');
    return;
  }

  confirmingClearDiagnostics.value = true;
  clearConfirmationSeconds.value = CLEAR_CONFIRMATION_SECONDS;
  clearConfirmationTimer = setInterval(() => {
    clearConfirmationSeconds.value -= 1;
    if (clearConfirmationSeconds.value <= 0) cancelClearDiagnosticsConfirmation();
  }, 1000);
}

function handleMaxDiagnosticEvents(value: number | null): void {
  if (value !== null) emit('update:maxDiagnosticEvents', value);
}

function diagnosticLevelLabel(level: DiagnosticLevel): string {
  const option = levelOptions.value.find(({ value }) => value === level);
  return option?.label ?? level;
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  if (d.toDateString() === now.toDateString()) {
    return diagnosticTimeFormatter.value.format(d);
  }
  return diagnosticDateTimeFormatter.value.format(d);
}

function formatDateTime(ts: number): string {
  return diagnosticDateTimeFormatter.value.format(new Date(ts));
}

function view() {
  const start = (diagnosticPage.value - 1) * DIAGNOSTIC_PAGE_SIZE;
  const total = filteredEvents.value.length;
  const entries = filteredEvents.value.slice(start, start + DIAGNOSTIC_PAGE_SIZE).map((event) => ({
    event,
    time: formatTime(event.ts),
    fullTime: formatDateTime(event.ts),
    level: diagnosticLevelLabel(event.level),
  }));
  return el(MaintenanceView, {
    t: i18n,
    entries,
    total,
    pageSize: DIAGNOSTIC_PAGE_SIZE,
    page: diagnosticPage.value,
    setPage: (value) => (diagnosticPage.value = value),
    level: levelFilter.value,
    levels: levelOptions.value.map((option) => ({
      ...option,
      label: option.label + ' ' + levelCounts.value[option.value],
    })),
    setLevel: (value) => (levelFilter.value = value as typeof levelFilter.value),
    code: codeFilter.value || '',
    codes: codeOptions.value,
    setCode: (value) => (codeFilter.value = value || null),
    limit: props.maxDiagnosticEvents,
    minLimit: DIAGNOSTIC_EVENT_LIMIT_MIN,
    maxLimit: DIAGNOSTIC_EVENT_LIMIT_MAX,
    setLimit: handleMaxDiagnosticEvents,
    resetConfirm: confirmingReset.value,
    clearCountdown: clearConfirmationSeconds.value,
    exportBackup: () => emit('exportSettings'),
    importBackup: chooseBackupFile,
    reset: handleResetClick,
    exportLog: () => emit('exportDiagnostics'),
    clear: handleClearDiagnosticsClick,
  });
}
onUnmounted(() => {
  clearResetConfirmTimer();
  cancelClearDiagnosticsConfirmation();
});
</script>

<template>
  <OneControl :render="view" />
  <input
    ref="fileInput"
    hidden
    type="file"
    accept="application/json,.json"
    @change="handleFileChange"
  />
</template>

<script lang="ts" setup>
/** Connection settings section. */
import { computed } from 'vue';
import { createElement as el } from 'react';
import PreferenceRow from './PreferenceRow.vue';
import { Input, NumberInput } from '@robert-stackflow/oneui';
import { NButton, NTag, NIcon } from 'naive-ui';
import { CheckmarkCircleOutline, CloseCircleOutline } from '@vicons/ionicons5';
import type { ConnectionStatus, DesktopIdentity } from '@/lib/api';
import { legacyDesktopName } from '@/lib/legacy';
import LegacyDesktopNotice from '@/shared/components/LegacyDesktopNotice.vue';
import UnsupportedDesktop from '@/shared/components/UnsupportedDesktop.vue';
import { DEFAULT_API_HOST, isLocalApiHost, isValidApiHost } from '@/lib/schema';

const props = defineProps<{
  host: string;
  port: number;
  secret: string;
  status: ConnectionStatus;
  version: string | null;
  /** The desktop that answered last; an older one keeps its update notice here. */
  desktop: DesktopIdentity | null;
  error: string | null;
  testing: boolean;
}>();

const emit = defineEmits<{
  'update:host': [value: string];
  'update:port': [value: number];
  'update:secret': [value: string];
  test: [];
}>();

import { useI18n } from '@/shared/i18n/engine';

const { t: i18n } = useI18n();

const isConnected = computed(() => props.status === 'connected');
/** Downloads carry cookies and sign-in headers to whatever machine this names. */
const hostValid = computed(() => isValidApiHost(props.host));
const remote = computed(() => hostValid.value && !isLocalApiHost(props.host));
const legacyDesktop = computed(() => props.desktop && legacyDesktopName(props.desktop));

/** Map API error names to translated messages. */
const ERROR_I18N: Record<string, [key: string, fallback: string]> = {
  ApiUnreachableError: ['error_api_unreachable', 'Cannot connect to Faster'],
  ApiAuthError: ['error_api_auth', 'API secret is incorrect'],
  ApiTimeoutError: ['error_api_timeout', 'Connection timed out'],
  ApiEngineStartingError: ['error_engine_starting', 'Faster engine is starting'],
  ApiEngineUnavailableError: ['error_engine_unavailable', 'Faster engine is unavailable'],
  UnknownError: ['error_unknown', 'An unknown error occurred'],
};

const errorMessage = computed(() => {
  if (!props.error) return null;
  const entry = ERROR_I18N[props.error] ?? ERROR_I18N.UnknownError!;
  return i18n(entry[0], entry[1]);
});
</script>

<template>
  <div class="section">
    <LegacyDesktopNotice v-if="legacyDesktop" :name="legacyDesktop" class="section__notice" />
    <div class="preference-group">
      <PreferenceRow
        :title="i18n('options_api_host_label')"
        control-id="api-host"
        width="min(260px,100%)"
        :render="
          () =>
            el(Input, {
              id: 'api-host',
              'aria-label': i18n('options_api_host_label'),
              value: host,
              placeholder: DEFAULT_API_HOST,
              'aria-invalid': !hostValid,
              onChange: (e) => emit('update:host', e.currentTarget.value.trim()),
            })
        "
      />
      <PreferenceRow
        :title="i18n('options_api_port_label')"
        control-id="api-port"
        :render="
          () =>
            el(NumberInput, {
              id: 'api-port',
              label: i18n('options_api_port_label'),
              value: port,
              min: 1024,
              max: 65535,
              onChange: (v: number) => emit('update:port', v),
            })
        "
      />
      <PreferenceRow
        :title="i18n('options_api_secret_label')"
        control-id="api-secret"
        width="min(260px,100%)"
        :render="
          () =>
            el(Input, {
              id: 'api-secret',
              'aria-label': i18n('options_api_secret_label'),
              type: 'password',
              autoComplete: 'off',
              value: secret,
              placeholder: i18n('options_api_secret_placeholder'),
              onChange: (e) => emit('update:secret', e.currentTarget.value),
            })
        "
      />
    </div>
    <p v-if="!hostValid" class="section__hint section__hint--error">
      {{
        i18n(
          'options_api_host_invalid',
          'Enter a host name or IP address, without http:// or a port.',
        )
      }}
    </p>
    <p v-else-if="remote" class="section__hint">
      {{
        i18n(
          'options_api_host_remote_hint',
          'Downloads go to Faster on this machine, with their cookies and sign-in headers. Use it only on a network you trust. Allow remote access in Faster and set an API secret.',
        )
      }}
    </p>

    <div class="section__row">
      <NButton type="primary" :loading="testing" @click="emit('test')">
        <Transition :name="testing ? 'text-swap' : 'text-swap-reverse'" mode="out-in">
          <span v-if="testing" key="testing">
            {{ i18n('options_testing_connection', 'Testing...') }}
          </span>
          <span v-else key="idle">
            {{ i18n('options_test_connection', 'Test Connection') }}
          </span>
        </Transition>
      </NButton>

      <Transition name="fade" mode="out-in">
        <span
          v-if="isConnected && version"
          key="ok"
          class="section__feedback section__feedback--ok"
        >
          <NIcon :size="16"><CheckmarkCircleOutline /></NIcon>
          {{
            desktop?.product === 'motrix-next'
              ? i18n('options_connection_success_motrix', 'Connected · Motrix Next')
              : i18n('options_connection_success_prefix', 'Connected · Faster')
          }}
          <NTag size="small" round>v{{ version }}</NTag>
        </span>
        <span
          v-else-if="error && error !== 'ApiCompatibilityError'"
          key="err"
          class="section__feedback section__feedback--err"
        >
          <NIcon :size="16"><CloseCircleOutline /></NIcon>
          {{ errorMessage }}
        </span>
      </Transition>
    </div>
    <Transition name="fade" mode="out-in">
      <UnsupportedDesktop
        v-if="error === 'ApiCompatibilityError'"
        :version="version"
        :checking="testing"
        class="section__compatibility"
        @retry="emit('test')"
      />
    </Transition>
  </div>
</template>

<style scoped>
.section {
  display: grid;
  gap: 14px;
}
.section__row {
  display: flex;
  justify-content: flex-end;
  align-items: center;
  gap: 12px;
  flex-wrap: wrap;
}
.section__feedback {
  display: flex;
  align-items: center;
  gap: 6px;
  margin-inline-end: auto;
  order: -1;
  font-size: 13px;
}
.section__hint {
  font-size: 12px;
  color: var(--muted);
}
.section__feedback--ok {
  color: var(--success);
}
.section__hint--error,
.section__feedback--err {
  color: var(--danger);
}
</style>

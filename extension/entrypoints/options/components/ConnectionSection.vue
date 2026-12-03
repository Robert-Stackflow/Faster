<script lang="ts" setup>
/** Connection settings section. */
import { computed, ref, watch } from 'vue';
import { createElement as el, type KeyboardEvent } from 'react';
import PreferenceRow from './PreferenceRow.vue';
import { Input, NumberInput } from '@robert-stackflow/oneui';
import { NButton } from 'naive-ui';
import type { DesktopIdentity } from '@/lib/api';
import { legacyDesktopName } from '@/lib/legacy';
import LegacyDesktopNotice from '@/shared/components/LegacyDesktopNotice.vue';
import UnsupportedDesktop from '@/shared/components/UnsupportedDesktop.vue';
import { DEFAULT_API_HOST, isLocalApiHost, isValidApiHost } from '@/lib/schema';

const props = defineProps<{
  host: string;
  port: number;
  secret: string;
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

function editableValue(read: () => string) {
  const input = ref(read());
  watch(read, (next, previous) => {
    if (input.value === previous) input.value = next;
  });
  return input;
}

const hostInput = editableValue(() => props.host);
const secretInput = editableValue(() => props.secret);
/** Downloads carry cookies and sign-in headers to whatever machine this names. */
const hostValid = computed(() => isValidApiHost(hostInput.value.trim()));
const remote = computed(() => hostValid.value && !isLocalApiHost(hostInput.value.trim()));
const legacyDesktop = computed(() => props.desktop && legacyDesktopName(props.desktop));

function commitHost() {
  const host = hostInput.value.trim();
  hostInput.value = host;
  if (hostValid.value && host !== props.host) emit('update:host', host);
}

function commitSecret() {
  if (secretInput.value !== props.secret) emit('update:secret', secretInput.value);
}

function commitOnEnter(event: KeyboardEvent<globalThis.HTMLInputElement>) {
  if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
    event.preventDefault();
    event.currentTarget.blur();
  }
}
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
              value: hostInput,
              placeholder: DEFAULT_API_HOST,
              'aria-invalid': !hostValid,
              onChange: (e) => (hostInput = e.currentTarget.value),
              onBlur: commitHost,
              onKeyDown: commitOnEnter,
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
              value: secretInput,
              placeholder: i18n('options_api_secret_placeholder'),
              onChange: (e) => (secretInput = e.currentTarget.value),
              onBlur: commitSecret,
              onKeyDown: commitOnEnter,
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
      <NButton type="primary" :loading="testing" :disabled="!hostValid" @click="emit('test')">
        <Transition :name="testing ? 'text-swap' : 'text-swap-reverse'" mode="out-in">
          <span v-if="testing" key="testing">
            {{ i18n('options_testing_connection', 'Testing...') }}
          </span>
          <span v-else key="idle">
            {{ i18n('options_test_connection', 'Test Connection') }}
          </span>
        </Transition>
      </NButton>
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
.section__hint {
  font-size: 12px;
  color: var(--muted);
}
.section__hint--error {
  color: var(--danger);
}
</style>

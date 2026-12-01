<script lang="ts" setup>
/** Download behavior settings section. */
import { computed } from 'vue';
import { createElement as el } from 'react';
import PreferenceRow from './PreferenceRow.vue';
import { Switch, NumberInput, Select } from '@robert-stackflow/oneui';
import CollapsePanel from '@/shared/components/CollapsePanel.vue';
import type {
  DesktopUnavailableAction,
  DesktopUnavailableSettings,
  InterceptionScope,
} from '@/lib/schema';

const props = defineProps<{
  enabled: boolean;
  interceptionScope: InterceptionScope;
  hideDownloadBar: boolean;
  canControlDownloadUi: boolean;
  showPopupAfterHandoff: boolean;
  desktopUnavailable: DesktopUnavailableSettings;
  forwardRequestHeaders: boolean;
  forwardCookies: boolean;
  altClickBypass: boolean;
}>();

const emit = defineEmits<{
  'update:enabled': [value: boolean];
  'update:scope': [value: Partial<InterceptionScope>];
  'update:hideDownloadBar': [value: boolean];
  'update:showPopupAfterHandoff': [value: boolean];
  'update:desktopUnavailable': [value: Partial<DesktopUnavailableSettings>];
  'update:forwardRequestHeaders': [value: boolean];
  'update:forwardCookies': [value: boolean];
  'update:altClickBypass': [value: boolean];
}>();

import { useI18n } from '@/shared/i18n/engine';

const { t: i18n } = useI18n();

const unavailableActionOptions = computed(() => [
  {
    label: i18n('options_desktop_unavailable_launch', 'Launch Faster'),
    value: 'launch',
  },
  {
    label: i18n('options_desktop_unavailable_browser', 'Use Browser'),
    value: 'browser',
  },
]);
const scopeFields = [
  ['browserDownloads', 'options_scope_browser_downloads_label'],
  ['magnet', 'options_scope_magnet_label'],
  ['ed2k', 'options_scope_ed2k_label'],
  ['thunder', 'options_scope_thunder_label'],
  ['incognito', 'options_scope_incognito_label', 'options_scope_incognito_hint'],
  [
    'otherExtensions',
    'options_scope_other_extensions_label',
    'options_scope_other_extensions_hint',
  ],
] as const satisfies readonly (readonly [keyof InterceptionScope, string, string?])[];
function toggle(id: string, key: string, checked: boolean, onChange: (value: boolean) => void) {
  const title = i18n(key);
  return { id, title, render: () => el(Switch, { id, checked, label: title, onChange }) };
}
function privacy() {
  return [
    toggle(
      'request-headers',
      'options_forward_request_headers_label',
      props.forwardRequestHeaders,
      (v) => emit('update:forwardRequestHeaders', v),
    ),
    toggle('cookies', 'options_forward_cookies_label', props.forwardCookies, (v) =>
      emit('update:forwardCookies', v),
    ),
  ];
}
function handling() {
  return [
    toggle('alt-click', 'options_alt_click_bypass_label', props.altClickBypass, (v) =>
      emit('update:altClickBypass', v),
    ),
    ...(props.canControlDownloadUi
      ? [
          toggle('hide-bar', 'options_hide_download_bar_label', props.hideDownloadBar, (v) =>
            emit('update:hideDownloadBar', v),
          ),
          toggle(
            'open-popup',
            'options_show_popup_after_handoff_label',
            props.showPopupAfterHandoff,
            (v) => emit('update:showPopupAfterHandoff', v),
          ),
        ]
      : []),
  ];
}
</script>

<template>
  <div class="preference-groups">
    <section class="preference-group">
      <PreferenceRow
        :title="i18n('options_enabled_label')"
        control-id="download-intercept"
        :render="
          () =>
            el(Switch, {
              id: 'download-intercept',
              checked: enabled,
              label: i18n('options_enabled_label'),
              onChange: (v) => emit('update:enabled', v),
            })
        "
      />
      <CollapsePanel :open="enabled"
        ><div class="protocol-list">
          <PreferenceRow
            v-for="[key, label, hint] in scopeFields"
            :key="key"
            :title="i18n(label)"
            :description="hint ? i18n(hint) : undefined"
            :control-id="'scope-' + key"
            :render="
              () =>
                el(Switch, {
                  id: 'scope-' + key,
                  checked: interceptionScope[key],
                  label: i18n(label),
                  onChange: (v) => emit('update:scope', { [key]: v }),
                })
            "
          /></div
      ></CollapsePanel>
    </section>
    <section>
      <h3>{{ i18n('options_privacy_section_label') }}</h3>
      <div class="preference-group">
        <PreferenceRow
          v-for="row in privacy()"
          :key="row.id"
          :title="row.title"
          :control-id="row.id"
          :render="row.render"
        />
      </div>
    </section>
    <section>
      <h3>{{ i18n('options_download_handling_section_label', 'Download handling') }}</h3>
      <div class="preference-group">
        <PreferenceRow
          v-for="row in handling()"
          :key="row.id"
          :title="row.title"
          :control-id="row.id"
          :render="row.render"
        />
        <PreferenceRow
          :title="i18n('options_desktop_unavailable_label')"
          control-id="unavailable"
          :render="
            () =>
              el(Select, {
                id: 'unavailable',
                label: i18n('options_desktop_unavailable_label'),
                value: desktopUnavailable.action,
                options: unavailableActionOptions,
                onChange: (v) =>
                  emit('update:desktopUnavailable', { action: v as DesktopUnavailableAction }),
              })
          "
        />
        <PreferenceRow
          v-if="desktopUnavailable.action === 'launch'"
          :title="i18n('options_desktop_startup_timeout_label')"
          control-id="timeout"
          :render="
            () =>
              el(NumberInput, {
                id: 'timeout',
                label: i18n('options_desktop_startup_timeout_label'),
                value: desktopUnavailable.startupTimeoutSeconds,
                min: 1,
                max: 60,
                unit: i18n('options_seconds_suffix'),
                onChange: (v: number) =>
                  emit('update:desktopUnavailable', { startupTimeoutSeconds: v }),
              })
          "
        />
        <PreferenceRow
          :title="i18n('options_desktop_open_link_label')"
          control-id="open-link"
          :render="
            () =>
              el(Switch, {
                id: 'open-link',
                label: i18n('options_desktop_open_link_label'),
                checked: desktopUnavailable.openLink,
                onChange: (v) => emit('update:desktopUnavailable', { openLink: v }),
              })
          "
        />
      </div>
    </section>
  </div>
</template>

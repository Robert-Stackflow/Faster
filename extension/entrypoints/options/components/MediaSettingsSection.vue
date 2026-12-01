<script setup lang="ts">
import { ref } from 'vue';
import { createElement as el } from 'react';
import {
  Segmented,
  Switch,
  Select,
  TagInput,
  Button,
  ConfirmDialog,
} from '@robert-stackflow/oneui';
import OneControl from '@/shared/components/OneControl.vue';
import PreferenceRow from './PreferenceRow.vue';
import { parseMediaSettings, type MediaSettings } from '@/lib/schema';
import { useI18n } from '@/shared/i18n/engine';
import MediaTypeRules from './MediaTypeRules.vue';
import MediaRegexRules from './MediaRegexRules.vue';
defineProps<{ value: MediaSettings }>();
const emit = defineEmits<{ change: [patch: Partial<MediaSettings>] }>();
const { t } = useI18n();
const active = ref('extensions');
const restoring = ref(false);
</script>
<template>
  <div class="media-preferences">
    <div class="preference-group">
      <PreferenceRow
        :title="t('media_discover')"
        :description="t('media_settings_capture_hint')"
        :render="
          () =>
            el(Switch, {
              label: t('media_discover'),
              checked: value.enabled,
              onChange: (checked) => emit('change', { enabled: checked }),
            })
        "
      />
    </div>
    <div class="media-rule-panel">
      <OneControl
        class="media-tab-switch"
        :render="
          () =>
            el(Segmented, {
              label: t('sniffer_tab'),
              value: active,
              options: [
                { value: 'extensions', label: t('options_file_extension_list_label') },
                { value: 'mime', label: 'MIME' },
                { value: 'regex', label: t('media_settings_regex') },
                { value: 'behavior', label: t('media_settings_behavior') },
              ],
              onChange: (v) => {
                active = v;
              },
            })
        "
      />
      <div v-if="active === 'extensions'" key="extensions">
        <MediaTypeRules
          :value="value.extensions"
          @update:value="emit('change', { extensions: $event })"
        />
      </div>
      <div v-else-if="active === 'mime'" key="mime">
        <MediaTypeRules
          mime
          :value="value.mimeTypes"
          @update:value="emit('change', { mimeTypes: $event })"
        />
      </div>
      <div v-else-if="active === 'regex'" key="regex">
        <MediaRegexRules
          :value="value.regexRules"
          @update:value="emit('change', { regexRules: $event })"
        />
      </div>
      <div v-else-if="active === 'behavior'" key="behavior" class="preference-group">
        <PreferenceRow
          :title="t('resources_preserve')"
          :render="
            () =>
              el(Switch, {
                label: t('resources_preserve'),
                checked: value.preserveOnNavigation,
                onChange: (checked) => emit('change', { preserveOnNavigation: checked }),
              })
          "
        />
        <PreferenceRow
          :title="t('media_settings_newest')"
          :render="
            () =>
              el(Switch, {
                label: t('media_settings_newest'),
                checked: value.newestFirst,
                onChange: (checked) => emit('change', { newestFirst: checked }),
              })
          "
        />
        <PreferenceRow
          :title="t('media_settings_quick')"
          :description="t('media_settings_quick_hint')"
          :render="
            () =>
              el(Switch, {
                label: t('media_settings_quick'),
                checked: value.quickDownload,
                onChange: (checked) => emit('change', { quickDownload: checked }),
              })
          "
        />
        <PreferenceRow
          :title="t('media_settings_deep')"
          :description="t('media_settings_deep_hint')"
          :render="
            () =>
              el(Switch, {
                label: t('media_settings_deep'),
                checked: value.alwaysDeepSearch,
                onChange: (checked) => emit('change', { alwaysDeepSearch: checked }),
              })
          "
        />
        <PreferenceRow
          :title="t('media_settings_name_from')"
          width="200px"
          :render="
            () =>
              el(Select, {
                label: t('media_settings_name_from'),
                value: value.nameFrom,
                options: ['file', 'title'].map((v) => ({
                  value: v,
                  label: t('media_settings_name_from_' + v),
                })),
                onChange: (v) => emit('change', { nameFrom: v as MediaSettings['nameFrom'] }),
              })
          "
        />
        <PreferenceRow
          :title="t('options_site_rules_label')"
          width="200px"
          :render="
            () =>
              el(Select, {
                label: t('options_site_rules_label'),
                value: value.siteMode,
                options: ['exclude', 'include'].map((v) => ({
                  value: v,
                  label: t('media_settings_' + v),
                })),
                onChange: (v) => emit('change', { siteMode: v as MediaSettings['siteMode'] }),
              })
          "
        />
        <PreferenceRow
          :title="t('options_api_host_label')"
          control-id="media-hosts"
          width="240px"
          :render="
            () =>
              el(TagInput, {
                value: value.excludedHosts,
                maxTags: 100,
                placeholder: '*.example.com',
                id: 'media-hosts',
                onChange: (excludedHosts) => emit('change', { excludedHosts }),
              })
          "
        />
      </div>
    </div>
    <footer class="media-settings-footer">
      <OneControl
        :render="
          () =>
            el(
              Button,
              { size: 'small', onClick: () => (restoring = true) },
              t('media_settings_restore'),
            )
        "
      />
      <OneControl
        v-if="restoring"
        :render="
          () =>
            el(ConfirmDialog, {
              open: true,
              title: t('media_settings_restore'),
              children: t('media_settings_restore_hint'),
              confirmLabel: t('media_settings_restore'),
              cancelLabel: t('media_cancel'),
              onClose: () => (restoring = false),
              onConfirm: () => emit('change', parseMediaSettings({})),
            })
        "
      />
    </footer>
  </div>
</template>
<style scoped>
.media-settings {
  min-width: 0;
}
.media-settings-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  margin-top: 20px;
}
</style>

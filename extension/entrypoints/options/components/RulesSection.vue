<script lang="ts" setup>
import PreferenceRow from './PreferenceRow.vue';
/** Download rule settings section. */
import { computed } from 'vue';
import { createElement as el } from 'react';
import { Switch, NumberInput, Select, TagInput } from '@robert-stackflow/oneui';
import type {
  DuplicateDownloadGuardSettings,
  FileExtensionRuleAction,
  FileExtensionRuleSettings,
  MinimumFileSizeSettings,
  SiteRule,
} from '@/lib/schema';
import { useI18n } from '@/shared/i18n/engine';
import { normalizeFileExtensionList } from '@/lib/file-extensions';
import SiteRulesSection from './SiteRulesSection.vue';

defineProps<{
  duplicateGuard: DuplicateDownloadGuardSettings;
  minimumFileSize: MinimumFileSizeSettings;
  fileExtensionRule: FileExtensionRuleSettings;
  siteRules: SiteRule[];
}>();

const emit = defineEmits<{
  'update:duplicateGuard': [value: Partial<DuplicateDownloadGuardSettings>];
  'update:minimumFileSize': [value: Partial<MinimumFileSizeSettings>];
  'update:fileExtensionRule': [value: Partial<FileExtensionRuleSettings>];
  addSiteRule: [rule: Omit<SiteRule, 'id'>];
  removeSiteRule: [id: string];
}>();

const { t: i18n } = useI18n();

const unknownSizeOptions = computed(() => [
  {
    label: i18n('options_min_size_unknown_intercept', 'Send to Faster'),
    value: 'intercept',
  },
  {
    label: i18n('options_min_size_unknown_skip', 'Use browser'),
    value: 'skip',
  },
]);

const extensionActionOptions = computed(() => [
  {
    label: i18n('options_file_extension_action_intercept', 'Send to Faster'),
    value: 'intercept',
  },
  {
    label: i18n('options_file_extension_action_skip', 'Use browser'),
    value: 'skip',
  },
]);
</script>
<template>
  <div class="preference-groups">
    <section class="preference-group">
      <PreferenceRow
        :title="i18n('options_duplicate_guard_label')"
        control-id="options_duplicate_guard_label"
        :render="
          () =>
            el(Switch, {
              id: 'options_duplicate_guard_label',
              label: i18n('options_duplicate_guard_label'),
              checked: duplicateGuard.enabled,
              onChange: (enabled) => emit('update:duplicateGuard', { enabled }),
            })
        "
      />
      <template v-if="duplicateGuard.enabled">
        <PreferenceRow
          :title="i18n('options_duplicate_guard_window_label')"
          control-id="options_duplicate_guard_window_label"
          width="148px"
          :render="
            () =>
              el(NumberInput, {
                id: 'options_duplicate_guard_window_label',
                label: i18n('options_duplicate_guard_window_label'),
                value: duplicateGuard.windowSeconds,
                min: 1,
                max: 300,
                unit: i18n('options_seconds_suffix'),
                onChange: (windowSeconds: number) =>
                  emit('update:duplicateGuard', { windowSeconds }),
              })
          "
        />
      </template>
      <PreferenceRow
        :title="i18n('options_file_extension_rule_label')"
        control-id="options_file_extension_rule_label"
        :render="
          () =>
            el(Switch, {
              id: 'options_file_extension_rule_label',
              label: i18n('options_file_extension_rule_label'),
              checked: fileExtensionRule.enabled,
              onChange: (enabled) => emit('update:fileExtensionRule', { enabled }),
            })
        "
      />
      <template v-if="fileExtensionRule.enabled">
        <PreferenceRow
          :title="i18n('options_file_extension_list_label')"
          control-id="options_file_extension_list_label"
          width="300px"
          :render="
            () =>
              el(TagInput, {
                id: 'options_file_extension_list_label',
                label: i18n('options_file_extension_list_label'),
                value: fileExtensionRule.extensions,
                placeholder: i18n('options_file_extension_list_placeholder'),
                onChange: (values) =>
                  emit('update:fileExtensionRule', {
                    extensions: normalizeFileExtensionList(values),
                  }),
              })
          "
        />
        <PreferenceRow
          :title="i18n('options_file_extension_listed_action_label')"
          control-id="options_file_extension_listed_action_label"
          width="200px"
          :render="
            () =>
              el(Select, {
                id: 'options_file_extension_listed_action_label',
                label: i18n('options_file_extension_listed_action_label'),
                value: fileExtensionRule.listedAction,
                options: extensionActionOptions,
                onChange: (value) =>
                  emit('update:fileExtensionRule', {
                    listedAction: value as FileExtensionRuleAction,
                  }),
              })
          "
        />
        <PreferenceRow
          :title="i18n('options_file_extension_unknown_action_label')"
          control-id="options_file_extension_unknown_action_label"
          width="200px"
          :render="
            () =>
              el(Select, {
                id: 'options_file_extension_unknown_action_label',
                label: i18n('options_file_extension_unknown_action_label'),
                value: fileExtensionRule.unknownAction,
                options: extensionActionOptions,
                onChange: (value) =>
                  emit('update:fileExtensionRule', {
                    unknownAction: value as FileExtensionRuleAction,
                  }),
              })
          "
        />
      </template>
      <PreferenceRow
        :title="i18n('options_min_size_label')"
        control-id="options_min_size_label"
        :render="
          () =>
            el(Switch, {
              id: 'options_min_size_label',
              label: i18n('options_min_size_label'),
              checked: minimumFileSize.enabled,
              onChange: (enabled) => emit('update:minimumFileSize', { enabled }),
            })
        "
      />
      <template v-if="minimumFileSize.enabled">
        <PreferenceRow
          :title="i18n('options_min_size_value_label')"
          control-id="options_min_size_value_label"
          width="148px"
          :render="
            () =>
              el(NumberInput, {
                id: 'options_min_size_value_label',
                label: i18n('options_min_size_value_label'),
                value: minimumFileSize.sizeMb,
                min: 0,
                unit: 'MB',
                onChange: (sizeMb: number) => emit('update:minimumFileSize', { sizeMb }),
              })
          "
        />
        <PreferenceRow
          :title="i18n('options_min_size_unknown_label')"
          control-id="options_min_size_unknown_label"
          width="200px"
          :render="
            () =>
              el(Select, {
                id: 'options_min_size_unknown_label',
                label: i18n('options_min_size_unknown_label'),
                value: minimumFileSize.unknownSizeAction,
                options: unknownSizeOptions,
                onChange: (value) =>
                  emit('update:minimumFileSize', {
                    unknownSizeAction: value as 'intercept' | 'skip',
                  }),
              })
          "
        />
      </template>
    </section>
    <section>
      <h3>{{ i18n('options_site_rules_label') }}</h3>
      <div class="preference-group">
        <SiteRulesSection
          :rules="siteRules"
          @add="emit('addSiteRule', $event)"
          @remove="emit('removeSiteRule', $event)"
        />
      </div>
    </section>
  </div>
</template>

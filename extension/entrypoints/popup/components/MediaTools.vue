<script setup lang="ts">
import { createElement as el } from 'react';
import {
  BlockedTab,
  Checkbox,
  Input,
  PasswordField,
  Segmented,
  Select,
  Switch,
  Textarea,
} from '@robert-stackflow/oneui';
import OneControl from '@/shared/components/OneControl.vue';
import OneButton from '@/shared/components/OneButton.vue';
import { mediaFailureKey } from '@/lib/media/presentation';
import type { MediaItem } from '@/lib/media/messages';
import MediaControls from './MediaControls.vue';
import { onMounted, onUnmounted, ref, useId, watch } from 'vue';
import { browser } from 'wxt/browser';
import { z } from '@/lib/validation';
import { NIcon } from 'naive-ui';
import {
  ChevronDownOutline,
  FolderOpenOutline,
  LayersOutline,
  OpenOutline,
  ScanOutline,
  VideocamOutline,
} from '@vicons/ionicons5';
import { useI18n } from '@/shared/i18n/engine';
import CollapsePanel from '@/shared/components/CollapsePanel.vue';
import { emptyMediaInput, MediaInputPlanSchema } from '@/lib/media/contracts';
import { type MediaTool } from '@/lib/media/tools';
const props = withDefaults(
  defineProps<{
    tabId: number;
    source?: MediaItem;
    active?: boolean;
    compact?: boolean;
    startImport?: boolean;
  }>(),
  {
    source: undefined,
    active: true,
    compact: false,
  },
);
const emit = defineEmits<{ created: [id: string] }>();
const { t } = useI18n();
const CAPTURES = [
  { value: 'deep', icon: ScanOutline },
  { value: 'cache', icon: LayersOutline },
  { value: 'video', icon: VideocamOutline },
] as const;
type Capture = (typeof CAPTURES)[number]['value'];
const mode = ref('stop');
const choice = ref<Capture>('deep');
const reload = ref(true);
const busy = ref(false);
const automatic = ref(false);
const mobile = ref(false);
const error = ref('');
const importOpen = ref(false);
type ToolView = 'capture' | 'player' | 'import' | 'preferences';
const toolId = useId();
function panelAttrs(view: ToolView) {
  return props.compact
    ? { role: 'tabpanel', id: toolId + '-' + view, 'aria-labelledby': toolId + '-tab-' + view }
    : {};
}
const toolView = ref<ToolView>(props.startImport ? 'import' : 'capture');
watch(
  () => props.startImport,
  (requested) => {
    if (requested) toolView.value = 'import';
  },
);
const keysOpen = ref(false);
const manifestOpen = ref(false);
const url = ref('');
const title = ref('');
const content = ref('');
const kind = ref<'hls' | 'dash' | 'collection'>('hls');
const key = ref('');
const iv = ref('');
const keys = ref<{ key: string; url: string }[]>([]);
const testKeys = ref(false);
const manifestFile = ref<InstanceType<typeof window.HTMLInputElement>>();
const keyFile = ref<InstanceType<typeof window.HTMLInputElement>>();
watch(
  () => props.source,
  (source) => {
    if (!source) return;
    url.value = source.url;
    title.value = source.title || source.filename;
    if (['hls', 'dash', 'collection'].includes(source.kind))
      kind.value = source.kind as 'hls' | 'dash' | 'collection';
    content.value =
      source.input?.manifests.find((manifest) => manifest.url === source.url)?.content ?? '';
    manifestOpen.value = Boolean(content.value);
  },
  { immediate: true },
);
async function send(command: MediaTool) {
  const result: unknown = await browser.runtime.sendMessage(command);
  if (result && typeof result === 'object' && 'error' in result)
    throw new Error(typeof result.error === 'string' ? result.error : 'operation_failed');
  return result;
}
async function refresh() {
  const result = z
    .object({
      mode: z.string(),
      automatic: z.boolean(),
      mobile: z.boolean(),
      keys: z.array(z.object({ key: z.string(), url: z.string() })),
    })
    .parse(await send({ type: 'MEDIA_TOOLS', tabId: props.tabId }));
  automatic.value = result.automatic;
  mobile.value = result.mobile;
  mode.value = result.mode;
  if (CAPTURES.some((capture) => capture.value === result.mode))
    choice.value = result.mode as Capture;
  keys.value = result.keys;
}
async function tool(value: Capture | 'stop') {
  busy.value = true;
  error.value = '';
  try {
    await send({
      type: 'MEDIA_MODE',
      tabId: props.tabId,
      mode: value,
      reload: reload.value && ['deep', 'cache'].includes(value),
    });
    mode.value = value;
  } catch (cause) {
    error.value = mediaFailureKey(cause instanceof Error ? cause.message : 'operation_failed');
  } finally {
    busy.value = false;
  }
}
async function behavior(type: 'MEDIA_AUTOMATIC' | 'MEDIA_MOBILE', enabled: boolean) {
  try {
    await send({ type, tabId: props.tabId, enabled });
  } catch (cause) {
    error.value = mediaFailureKey(cause instanceof Error ? cause.message : 'operation_failed');
  }
}
function hex(value: string) {
  const trimmed = value.trim().replace(/^0x/i, '');
  if (/^[a-f\d]{32}$/i.test(trimmed)) return trimmed.toLowerCase();
  const bytes = Uint8Array.from(window.atob(trimmed), (char) => char.charCodeAt(0));
  if (bytes.length !== 16) throw new Error('media_invalid');
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}
async function loadFile(event: InstanceType<typeof window.Event>, isKey = false) {
  const input = event.target as InstanceType<typeof window.HTMLInputElement>;
  const file = input.files?.[0];
  input.value = '';
  if (!file) return;
  if (isKey) {
    if (file.size !== 16) {
      error.value = 'media_invalid';
      return;
    }
    key.value = Array.from(new Uint8Array(await file.arrayBuffer()), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('');
  } else if (file.size <= 512 * 1024) {
    content.value = await file.text();
    manifestOpen.value = true;
  }
}
async function inspect() {
  busy.value = true;
  error.value = '';
  try {
    const parsedUrl = new URL(url.value.trim());
    if (!['http:', 'https:'].includes(parsedUrl.protocol)) throw new Error('media_invalid');
    const input = props.source?.input
      ? MediaInputPlanSchema.parse(props.source.input)
      : emptyMediaInput();
    input.keys = [];
    if (kind.value === 'collection' && content.value.trim())
      input.tracks = [
        {
          id: 'sequence',
          type: 'muxed',
          urls: content.value
            .split(/\r?\n/)
            .map((line) => line.trim())
            .filter(Boolean)
            .map((line) => new URL(line, parsedUrl).href),
        },
      ];
    else if (content.value.trim())
      input.manifests = [{ url: url.value.trim(), content: content.value }];
    const overrideIv = iv.value.trim() ? hex(iv.value) : '';
    if (key.value.trim()) input.keys.push({ url: '', key: hex(key.value), iv: overrideIv });
    else if (testKeys.value)
      input.keys = keys.value
        .slice(0, 64)
        .map((value) => ({ url: '', key: value.key, iv: overrideIv }));
    const result = z.object({ id: z.uuid() }).parse(
      await send({
        type: 'MEDIA_IMPORT',
        title: title.value,
        tabId: props.tabId,
        frameId: props.source?.frameId,
        url: url.value.trim(),
        kind: kind.value,
        input,
      }),
    );
    emit('created', result.id);
  } catch {
    error.value = 'media_invalid';
  } finally {
    busy.value = false;
  }
}
onMounted(() => {
  void refresh().catch(() => undefined);
  browser.storage.onChanged.addListener(changed);
});
const changed: Parameters<typeof browser.storage.onChanged.addListener>[0] = (changes, area) => {
  const value = changes.mediaTools;
  const modeOf = (raw: unknown) =>
    z
      .record(z.string(), z.object({ mode: z.string() }))
      .catch({})
      .parse(raw)[String(props.tabId)]?.mode;
  if (area === 'session' && value && modeOf(value.newValue) !== modeOf(value.oldValue))
    void refresh().catch(() => undefined);
};
watch(
  () => props.tabId,
  () => {
    void refresh().catch(() => undefined);
  },
);
onUnmounted(() => browser.storage.onChanged.removeListener(changed));
function pick(value: Capture) {
  if (mode.value === 'stop') choice.value = value;
}
function openSettings() {
  void browser.tabs.create({ url: browser.runtime.getURL('/options.html') + '#media' });
}
</script>
<template>
  <section class="media-tools" :class="{ 'media-tools--compact': compact }">
    <div v-if="error" class="inline-problem" role="alert">
      <span>{{ t(error) }}</span
      ><OneButton icon-only :label="t('media_settings_close_preview')" @click="error = ''"
        >×</OneButton
      >
    </div>

    <OneControl
      v-if="compact"
      class="tool-tabs"
      :render="
        () =>
          el(BlockedTab<ToolView>, {
            label: t('resources_tools'),
            value: toolView,
            options: (
              [
                { value: 'capture', label: t('resources_capture') },
                { value: 'player', label: t('resources_controls') },
                { value: 'import', label: t('resources_import') },
                { value: 'preferences', label: t('media_settings_title') },
              ] as const
            ).map((option) => ({
              ...option,
              id: toolId + '-tab-' + option.value,
              panelId: toolId + '-' + option.value,
            })),
            onChange: (value) => (toolView = value),
          })
      "
    />
    <!-- Capture: the one control that changes how the page is read. -->
    <div
      v-show="!compact || toolView === 'capture'"
      v-bind="panelAttrs('capture')"
      class="capture"
      :class="{ 'capture--live': mode !== 'stop' }"
    >
      <OneControl
        :render="
          () =>
            el(Segmented, {
              fullWidth: compact,
              label: t('resources_tools'),
              value: choice,
              options: CAPTURES.map((c) => ({
                value: c.value,
                label: t('resources_' + c.value),
                disabled: mode !== 'stop' && mode !== c.value,
              })),
              onChange: (v) => {
                const match = CAPTURES.find((c) => c.value === v);
                if (match) pick(match.value);
              },
            })
        "
      />
      <p v-if="!compact" class="capture-hint">{{ t('resources_' + choice + '_hint') }}</p>
      <div class="capture__run">
        <OneControl
          v-if="['deep', 'cache'].includes(choice)"
          :render="
            () =>
              el(Checkbox, {
                label: t('resources_reload'),
                checked: reload,
                disabled: mode !== 'stop',
                onChange: (v) => (reload = v),
              })
          "
        />
        <span class="capture__space" />
        <OneButton
          :variant="mode === 'stop' ? 'primary' : 'danger'"
          :loading="busy"
          @click="tool(mode === 'stop' ? choice : 'stop')"
          >{{ t(mode === 'stop' ? 'resources_start' : 'resources_stop') }}</OneButton
        >
      </div>
    </div>

    <MediaControls
      v-if="!compact || toolView === 'player'"
      v-bind="panelAttrs('player')"
      class="tool-block"
      :tab-id="tabId"
      :active="active"
      :show-heading="!compact"
    />

    <div
      v-show="!compact || toolView === 'import'"
      v-bind="panelAttrs('import')"
      class="tool-block import-panel"
    >
      <OneButton
        v-if="!compact"
        variant="ghost"
        class="disclosure"
        :aria-expanded="importOpen"
        @click="importOpen = !importOpen"
      >
        <h3 class="tool-title">{{ t('resources_import') }}</h3>
        <NIcon class="disclosure__chevron" :class="{ 'disclosure__chevron--open': importOpen }"
          ><ChevronDownOutline
        /></NIcon>
      </OneButton>
      <CollapsePanel :open="compact || importOpen">
        <form class="import" @submit.prevent="inspect">
          <div class="import__source">
            <label class="field">
              <span>{{ t('resources_url') }}</span>
              <OneControl
                :render="
                  () =>
                    el(Input, {
                      value: url,
                      'aria-label': t('resources_url'),
                      placeholder: 'https://…',
                      onChange: (e) => (url = e.currentTarget.value),
                    })
                "
              />
            </label>
            <div class="field">
              <div class="field__head">
                <OneButton
                  variant="ghost"
                  :aria-expanded="manifestOpen"
                  :aria-controls="toolId + '-manifest'"
                  @click="manifestOpen = !manifestOpen"
                >
                  {{ t('resources_manifest') }}
                  <NIcon
                    class="disclosure__chevron"
                    :class="{ 'disclosure__chevron--open': manifestOpen }"
                    ><ChevronDownOutline
                  /></NIcon>
                </OneButton>
                <OneButton variant="secondary" @click="manifestFile?.click()">
                  <template #icon
                    ><NIcon><FolderOpenOutline /></NIcon
                  ></template>
                  {{ t('resources_open_file') }}
                </OneButton>
              </div>
              <CollapsePanel :id="toolId + '-manifest'" :open="manifestOpen">
                <OneControl
                  :render="
                    () =>
                      el(Textarea, {
                        value: content,
                        'aria-label': t('resources_manifest'),
                        rows: 3,
                        onChange: (e) => (content = e.currentTarget.value),
                      })
                  "
                />
              </CollapsePanel>
              <input
                ref="manifestFile"
                class="file"
                type="file"
                tabindex="-1"
                accept=".m3u8,.m3u,.mpd,.txt"
                :aria-label="t('resources_manifest')"
                @change="loadFile($event)"
              />
            </div>
          </div>
          <div class="import__output">
            <label class="field">
              <span>{{ t('resources_name') }}</span>
              <OneControl
                :render="
                  () =>
                    el(Input, {
                      value: title,
                      'aria-label': t('resources_name'),
                      onChange: (e) => (title = e.currentTarget.value),
                    })
                "
              />
            </label>
            <label class="field field--type">
              <span>{{ t('resources_type') }}</span>
              <OneControl
                :render="
                  () =>
                    el(Select, {
                      label: t('resources_type'),
                      value: kind,
                      options: [
                        { value: 'hls', label: 'HLS' },
                        { value: 'dash', label: 'DASH' },
                        { value: 'collection', label: t('resources_sequence') },
                      ],
                      onChange: (v) => {
                        if (v === 'hls' || v === 'dash' || v === 'collection') kind = v;
                      },
                    })
                "
              />
            </label>
          </div>
          <div class="import__advanced">
            <OneButton
              class="import__disclosure"
              variant="ghost"
              :aria-expanded="keysOpen"
              :aria-controls="toolId + '-keys'"
              @click="keysOpen = !keysOpen"
            >
              {{ t('resources_key') }}
              <NIcon class="disclosure__chevron" :class="{ 'disclosure__chevron--open': keysOpen }">
                <ChevronDownOutline />
              </NIcon>
            </OneButton>
            <CollapsePanel :id="toolId + '-keys'" :open="keysOpen">
              <div class="key-fields">
                <div class="import__pair">
                  <div class="field">
                    <span class="field__head"
                      >{{ t('resources_key') }}
                      <OneButton
                        variant="secondary"
                        icon-only
                        :label="t('resources_open_file')"
                        :tooltip="t('resources_open_file')"
                        @click="keyFile?.click()"
                      >
                        <template #icon
                          ><NIcon><FolderOpenOutline /></NIcon
                        ></template> </OneButton
                    ></span>
                    <OneControl
                      :render="
                        () =>
                          el(PasswordField, {
                            value: key,
                            'aria-label': t('resources_key'),
                            placeholder: 'Hex / Base64',
                            autoComplete: 'off',
                            onChange: (v) => (key = v),
                          })
                      "
                    />
                    <input
                      ref="keyFile"
                      class="file"
                      type="file"
                      tabindex="-1"
                      :aria-label="t('resources_key')"
                      @change="loadFile($event, true)"
                    />
                  </div>
                  <label class="field">
                    <span>IV</span>
                    <OneControl
                      :render="
                        () =>
                          el(Input, {
                            value: iv,
                            'aria-label': 'IV',
                            placeholder: 'Hex / Base64',
                            onChange: (e) => (iv = e.currentTarget.value),
                          })
                      "
                    />
                  </label>
                </div>
                <OneControl
                  :render="
                    () =>
                      el(Checkbox, {
                        label: t('resources_test_keys') + ' (' + keys.length + ')',
                        checked: testKeys,
                        disabled: !!key,
                        onChange: (v) => (testKeys = v),
                      })
                  "
                />
              </div>
            </CollapsePanel>
          </div>
          <div class="import__actions">
            <OneButton v-if="!compact" @click="refresh" variant="ghost">{{
              t('media_scan')
            }}</OneButton>
            <OneButton submit variant="primary" :loading="busy">{{ t('media_inspect') }}</OneButton>
          </div>
        </form>
      </CollapsePanel>
    </div>

    <div
      v-show="!compact || toolView === 'preferences'"
      v-bind="panelAttrs('preferences')"
      class="tool-block"
    >
      <div class="switches">
        <label class="switch">
          <span>{{ t('resources_auto') }}</span>
          <OneControl
            :render="
              () =>
                el(Switch, {
                  label: t('resources_auto'),
                  checked: automatic,
                  onChange: (v) => {
                    automatic = v;
                    behavior('MEDIA_AUTOMATIC', v);
                  },
                })
            "
          />
        </label>
        <label class="switch">
          <span>{{ t('resources_mobile') }}</span>
          <OneControl
            :render="
              () =>
                el(Switch, {
                  label: t('resources_mobile'),
                  checked: mobile,
                  onChange: (v) => {
                    mobile = v;
                    behavior('MEDIA_MOBILE', v);
                  },
                })
            "
          />
        </label>
      </div>
    </div>

    <OneButton v-if="!compact" class="settings-link" @click="openSettings" variant="ghost">
      {{ t('media_settings_title') }}
      <template #icon
        ><NIcon><OpenOutline /></NIcon
      ></template>
    </OneButton>
  </section>
</template>
<style scoped>
.media-tools {
  container: tools / inline-size;
  display: grid;
  gap: 4px;
}
/* Every block below the capture reads as a quiet section of the same sheet. */
.tool-block {
  padding: 12px 4px;
  border-top: 1px solid var(--color-outline-variant);
}
:deep(.tool-title) {
  margin: 0;
  color: var(--color-on-surface);
  font-size: 13px;
  font-weight: 600;
  line-height: 1.4;
}

.capture {
  display: grid;
  gap: 10px;
  padding: 4px 0 12px;
}
.capture__run {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 28px;
}
.capture__space {
  flex: 1;
}
.disclosure {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 24px;
  padding: 0;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;
}
.disclosure:focus-visible {
  outline: 2px solid var(--color-primary);
  outline-offset: 4px;
  border-radius: var(--radius-sm);
}
.disclosure__chevron {
  margin-inline-start: auto;
  color: var(--color-on-surface-variant);
  transition: transform 0.2s var(--m3-ease-emphasized);
}
.disclosure__chevron--open {
  transform: rotate(180deg);
}
.import {
  display: grid;
  gap: 16px;
  padding-top: 10px;
}
.import__source {
  display: grid;
  gap: 12px;
}
.import__output,
.import__pair {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 8px;
}
.import__output {
  grid-template-columns: minmax(0, 1fr) minmax(88px, 27%);
  align-items: end;
}
.import__advanced {
  border-block: 1px solid var(--line);
  padding-block: 5px;
}
.import__advanced :deep(.import__disclosure) {
  inline-size: 100%;
  justify-content: start;
}
.import__advanced :deep(.one-button-content) {
  inline-size: 100%;
  justify-content: space-between;
}
.import__advanced :deep(.key-fields) {
  padding: 6px 0 10px;
}
.key-fields .import__pair {
  align-items: end;
}
@media (max-width: 340px) {
  .key-fields .import__pair {
    grid-template-columns: minmax(0, 1fr);
  }
}
.field {
  display: grid;
  gap: 4px;
  min-width: 0;
  color: var(--color-on-surface-variant);
  font-size: 12px;
}
.field__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.file {
  display: none;
}
.import__actions {
  display: flex;
  justify-content: flex-end;
  gap: 6px;
}

.switches {
  display: grid;
  gap: 4px;
}
.switch {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 28px;
  font-size: 13px;
  cursor: pointer;
}
.settings-link {
  justify-self: start;
  margin: 4px 4px 0;
  color: var(--color-on-surface-variant);
  font-size: 12px;
}
</style>

<style scoped>
.capture-hint {
  margin: 6px 0;
  color: var(--muted);
  font-size: 11px;
}
.field :deep(textarea) {
  width: 100%;
  resize: vertical;
}
.key-fields {
  display: grid;
  gap: 8px;
}
.media-tools--compact {
  font-size: 13px;
  line-height: 1.45;
  gap: 10px;
}
.media-tools--compact .tool-tabs {
  min-width: 0;
}
.media-tools--compact .tool-tabs :deep([role='tablist']) {
  --blocked-min-width: 100%;
}
.media-tools--compact .tool-tabs :deep([role='tab']) {
  flex: 1;
  min-width: max-content;
  padding-inline: 8px;
}
.media-tools--compact .capture,
.media-tools--compact .tool-block {
  min-width: 0;
  padding: 0;
  border: 0;
}
.media-tools--compact .import {
  padding: 4px 0;
  gap: 16px;
}
.media-tools--compact .capture :deep([role='group'] button) {
  padding-inline: 7px;
}
.media-tools--compact .field--type :deep(button) {
  width: 100%;
}
.media-tools--compact :deep(.disclosure .one-button-content) {
  width: 100%;
  justify-content: space-between;
}
</style>

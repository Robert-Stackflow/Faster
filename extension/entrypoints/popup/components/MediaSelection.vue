<script setup lang="ts">
import OneButton from '@/shared/components/OneButton.vue';
import { computed, ref, watch } from 'vue';
import { NIcon } from 'naive-ui';
import OneControl from '@/shared/components/OneControl.vue';
import { createElement as el } from 'react';
import { Select, NumberInput, Spinner } from '@robert-stackflow/oneui';

import { ChevronBackOutline } from '@vicons/ionicons5';
import type { MediaItem } from '@/lib/media/messages';
import { selectionError, type MediaSelection, type MediaTrack } from '@/lib/media/contracts';
import {
  mediaFailureKey,
  mediaTrackLabel,
  mediaSize,
  mediaDuration,
} from '@/lib/media/presentation';
import { useI18n } from '@/shared/i18n/engine';
const { t: i18n, effectiveLocale } = useI18n();

const props = defineProps<{ item: MediaItem; busy: boolean }>();
const emit = defineEmits<{
  inspect: [];
  downloadFile: [];
  refresh: [];
  cancel: [];
  submit: [selection: MediaSelection];
  back: [];
  advanced: [];
}>();
const operation = computed(() => props.item.operation);
const presentation = computed(() =>
  operation.value?.probe?.state === 'ready' ? operation.value.probe.presentation : null,
);
const form = ref<MediaSelection | null>(null);
let formProbeId = '';
watch(
  presentation,
  (value) => {
    if (value && operation.value && formProbeId !== operation.value.probeId) {
      form.value = { ...value.defaults };
      formProbeId = operation.value.probeId;
    }
  },
  { immediate: true },
);
/** A collection whose tracks could not be told apart lists them as one composition. */
function trackLabel(track: MediaTrack) {
  return track.id.startsWith('composition')
    ? i18n('resources_kind_collection')
    : mediaTrackLabel(track, effectiveLocale.value, i18n('media_includes_audio'));
}
const videoOptions = computed(
  () =>
    presentation.value?.tracks
      .filter((track) => ['video', 'muxed'].includes(track.type))
      .map((track) => ({
        label: trackLabel(track),
        value: track.id,
      })) ?? [],
);
const audioOptions = computed(
  () =>
    presentation.value?.tracks
      .filter((track) => {
        const video = presentation.value?.tracks.find((item) => item.id === form.value?.videoId);
        if (video?.type === 'muxed') return track.id === video.id;
        return track.type === 'audio' || (!video && track.type === 'muxed');
      })
      .map((track) => ({
        label: trackLabel(track),
        value: track.id,
      })) ?? [],
);
const subtitleOptions = computed(
  () =>
    presentation.value?.tracks
      .filter((track) => track.type === 'subtitle')
      .map((track) => ({
        label: trackLabel(track),
        value: track.id,
      })) ?? [],
);
const formatOptions = computed(
  () =>
    presentation.value?.formats.map((value) => ({
      label: value.toUpperCase(),
      value,
    })) ?? [],
);
watch(
  () => form.value?.videoId,
  (id) => {
    if (!form.value?.audioId || !presentation.value) return;
    const video = presentation.value.tracks.find((track) => track.id === id);
    const audio = presentation.value.tracks.find((track) => track.id === form.value?.audioId);
    if (video?.type === 'muxed') form.value.audioId = video.id;
    else if (video && audio?.type === 'muxed') {
      form.value.audioId =
        presentation.value.tracks.find((track) => track.type === 'audio')?.id ?? null;
    }
  },
);
watch(
  () => form.value?.format,
  (format) => {
    if (format === 'vtt' && form.value) {
      form.value.videoId = null;
      form.value.audioId = null;
      form.value.subtitleId ??= subtitleOptions.value[0]?.value ?? null;
    }
  },
);
const invalid = computed(() =>
  presentation.value && form.value ? selectionError(presentation.value, form.value) : null,
);
const pending = computed(
  () => operation.value && ['probing', 'submitting', 'cancelling'].includes(operation.value.state),
);
const canInspect = computed(
  () =>
    ['hls', 'dash', 'collection'].includes(props.item.kind) &&
    (!operation.value || ['failed', 'cancelled'].includes(operation.value.state)),
);
const unsupported = computed(() => props.item.kind === 'embedded' || props.item.method !== 'GET');
const fileKind = computed(() =>
  ['file', 'fragment', 'subtitle', 'image', 'json'].includes(props.item.kind),
);
const ready = computed(() =>
  Boolean(presentation.value && form.value && operation.value?.state === 'ready'),
);
function submit() {
  if (form.value && !invalid.value) emit('submit', { ...form.value });
}
</script>

<template>
  <section class="media-selection" :aria-label="i18n('media_options')" :aria-busy="busy">
    <div class="media-actions">
      <OneButton icon-only :label="i18n('media_back')" @click="emit('back')" variant="ghost">
        <template #icon>
          <NIcon><ChevronBackOutline /></NIcon>
        </template>
      </OneButton>
      <OneButton
        v-if="['hls', 'dash'].includes(item.kind)"
        class="media-back"
        :title="`${i18n('resources_key')} / ${i18n('resources_manifest')}`"
        @click="emit('advanced')"
        variant="ghost"
      >
        <span class="media-link"
          >{{ i18n('resources_key') }} / {{ i18n('resources_manifest') }}</span
        >
      </OneButton>
      <span class="media-actions__space" />
      <template v-if="ready && presentation">
        <OneButton :disabled="busy" @click="emit('cancel')">{{ i18n('media_cancel') }}</OneButton>
        <OneButton
          variant="primary"
          :disabled="busy || Boolean(invalid)"
          :loading="busy"
          @click="submit"
          >{{ presentation.live ? i18n('media_record') : i18n('media_download') }}</OneButton
        >
      </template>
      <OneButton
        v-else-if="fileKind && !unsupported"
        variant="primary"
        :loading="busy"
        @click="emit('downloadFile')"
        >{{ i18n('media_download') }} · {{ i18n('media_original') }}</OneButton
      >
      <template v-else-if="!fileKind && !unsupported && operation?.state !== 'submitted'">
        <OneButton v-if="pending" :disabled="busy" @click="emit('cancel')">{{
          i18n('media_cancel')
        }}</OneButton>
        <OneButton v-if="pending && operation?.error" :loading="busy" @click="emit('refresh')">{{
          i18n('media_retry')
        }}</OneButton>
        <OneButton v-if="canInspect" variant="primary" :loading="busy" @click="emit('inspect')">{{
          i18n('media_inspect')
        }}</OneButton>
      </template>
    </div>
    <header class="media-heading">
      <h3 id="media-options-heading" tabindex="-1">
        {{ item.filename || item.title || i18n('media_source') }}
      </h3>
      <p class="media-meta">
        {{
          item.kind === 'embedded'
            ? i18n('media_waiting')
            : ['hls', 'dash'].includes(item.kind)
              ? item.kind.toUpperCase()
              : i18n(`resources_kind_${item.kind}`)
        }}
        · {{ mediaSize(item.size, effectiveLocale, i18n('media_size_unknown')) }}
        <template v-if="presentation">
          ·
          {{
            presentation.live
              ? i18n('media_live')
              : presentation.durationMs === null
                ? i18n('media_duration_unknown')
                : mediaDuration(presentation.durationMs, effectiveLocale)
          }}</template
        >
      </p>
    </header>
    <p class="selection-feedback" v-if="unsupported">
      {{ item.kind === 'embedded' ? i18n('media_waiting') : i18n('media_unsupported') }}
    </p>
    <p class="selection-feedback" v-if="operation?.error" role="alert">
      {{ i18n(mediaFailureKey(operation.error)) }}
    </p>
    <div v-if="pending" class="media-progress" role="status" aria-live="polite">
      <OneControl
        v-if="!operation?.error"
        :render="() => el(Spinner, { size: 16, decorative: true })"
      />
      <span>{{
        operation?.state === 'submitting'
          ? i18n('media_confirming')
          : operation?.state === 'cancelling'
            ? i18n('media_cancelling')
            : i18n('media_loading')
      }}</span>
    </div>
    <p
      class="selection-feedback"
      v-if="operation?.state === 'submitted' || item.sentToDesktop"
      role="status"
    >
      {{ i18n('media_submitted') }}
    </p>
    <p class="selection-feedback" v-if="operation?.state === 'cancelled'">
      {{ i18n('media_cancelled') }}
    </p>

    <form v-if="presentation && form && ready" class="selection-fields" @submit.prevent="submit">
      <div class="selection-field">
        <span>{{ i18n('media_video') }}</span
        ><OneControl
          :render="
            () =>
              el(Select, {
                label: i18n('media_video'),
                disabled: busy,
                value: form!.videoId || '',
                options: [{ value: '', label: i18n('media_no_video') }, ...videoOptions],
                onChange: (v) => (form!.videoId = v || null),
              })
          "
        />
      </div>
      <div class="selection-field">
        <span>{{ i18n('media_audio') }}</span
        ><OneControl
          :render="
            () =>
              el(Select, {
                label: i18n('media_audio'),
                disabled: busy,
                value: form!.audioId || '',
                options: [{ value: '', label: i18n('media_no_audio') }, ...audioOptions],
                onChange: (v) => (form!.audioId = v || null),
              })
          "
        />
      </div>
      <div class="selection-field">
        <span>{{ i18n('media_subtitles') }}</span
        ><OneControl
          :render="
            () =>
              el(Select, {
                label: i18n('media_subtitles'),
                disabled: busy,
                value: form!.subtitleId || '',
                options: [{ value: '', label: i18n('media_no_subtitles') }, ...subtitleOptions],
                onChange: (v) => (form!.subtitleId = v || null),
              })
          "
        />
      </div>
      <div class="selection-field">
        <span>{{ i18n('media_format') }}</span
        ><OneControl
          :render="
            () =>
              el(Select, {
                label: i18n('media_format'),
                disabled: busy,
                value: form!.format || '',
                options: formatOptions,
                onChange: (v) => {
                  const item = formatOptions.find((o) => o.value === v);
                  if (item) form!.format = item.value;
                },
              })
          "
        />
      </div>
      <div v-if="!presentation.live && presentation.kind !== 'collection'" class="selection-field">
        <span>{{ i18n('resources_start_time') }}</span
        ><OneControl
          :render="
            () =>
              el(NumberInput, {
                label: i18n('resources_start_time'),
                value: form!.startTimeSeconds ?? 0,
                min: 0,
                max: 31536000,
                disabled: busy,
                onChange: (v: number) => (form!.startTimeSeconds = v),
              })
          "
        />
      </div>
      <div v-if="!presentation.live && presentation.kind !== 'collection'" class="selection-field">
        <span>{{ i18n('resources_end_time') }}</span
        ><OneControl
          :render="
            () =>
              el(NumberInput, {
                label: i18n('resources_end_time'),
                value: form!.endTimeSeconds ?? 0,
                min: 0,
                max: 31536000,
                disabled: busy,
                onChange: (v: number) => (form!.endTimeSeconds = v),
              })
          "
        />
      </div>
      <div v-if="presentation.live" class="selection-field">
        <span>{{ i18n('media_record_limit') }}</span
        ><OneControl
          :render="
            () =>
              el(NumberInput, {
                label: i18n('media_record_limit'),
                value: form!.recordTimeSeconds ?? 0,
                min: 0,
                max: 31536000,
                disabled: busy,
                onChange: (v: number) => (form!.recordTimeSeconds = v),
              })
          "
        />
      </div>
      <p v-if="presentation.live" class="media-meta">
        {{ i18n('media_record_hint') }}
      </p>
      <p class="selection-feedback" v-if="invalid" role="alert">{{ i18n('media_invalid') }}</p>
    </form>
    <p v-if="canInspect && !unsupported" class="media-meta">
      {{ i18n('media_inspect_hint') }}
    </p>
  </section>
</template>

<style scoped>
.media-selection {
  display: grid;
  /* An auto column grows to its widest child's min-content: one row of
     buttons wider than the popup pushed every field past its right edge,
     where the popup clips it (#118). */
  grid-template-columns: minmax(0, 1fr);
  gap: 12px;
}
h3 {
  font-size: 15px;
  overflow-wrap: anywhere;
  line-height: 1.45;
}
.media-meta {
  color: var(--color-on-surface-variant);
  font-size: 12px;
}
.media-heading {
  display: grid;
  gap: 4px;
}
.media-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-top: 4px;
  min-width: 0;
}
.media-actions__space {
  flex: 1;
}
/* The way out reads as a quiet link, aligned with the text above it. Links
   give way to the next step when the row is short, ending in an ellipsis. */
.media-back {
  margin-inline-start: -8px;
  color: var(--color-on-surface-variant);
  flex-shrink: 1;
  min-width: 0;
}
/* The button's content is a flex row; only an element of its own can end
   in an ellipsis. */
.media-link {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}
.media-back + .media-back {
  margin-inline-start: 0;
}
.media-progress {
  display: flex;
  align-items: center;
  gap: 12px;
  font-size: 13px;
  min-height: 32px;
}
.n-form {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 8px;
}
.n-form-item {
  margin: 0;
}
.n-input-number {
  width: 100%;
}
</style>

<style scoped>
.selection-fields {
  display: grid;
  gap: 10px;
}
.selection-field {
  display: grid;
  gap: 4px;
  min-width: 0;
}
.selection-field > span,
.selection-feedback {
  font-size: 12px;
  color: var(--muted);
}
.selection-feedback[role='alert'] {
  color: var(--danger);
}
</style>

<style scoped>
.media-selection {
  align-content: start;
  gap: 12px;
}
.media-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
  margin: 0;
  padding: 0;
}
.media-heading h3 {
  font-size: 15px;
  line-height: 1.4;
  overflow-wrap: anywhere;
}
.selection-fields {
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
}
.selection-field {
  grid-template-columns: minmax(68px, 0.7fr) minmax(0, 2.3fr);
  align-items: center;
  gap: 12px;
  padding-block: 7px;
}
.selection-field > div,
.selection-field :deep([role='combobox']) {
  min-width: 0;
  width: 100%;
  max-width: 100%;
}
.selection-field :deep([role='combobox'] > span) {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.selection-fields > p {
  grid-column: 1/-1;
}
@media (max-width: 340px) {
  .selection-fields {
    grid-template-columns: 1fr;
  }
}
</style>

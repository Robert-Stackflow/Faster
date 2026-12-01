<script setup lang="ts">
import { createElement as el } from 'react';
import { EmptyState, Input } from '@robert-stackflow/oneui';
import OneControl from '@/shared/components/OneControl.vue';
import OneButton from '@/shared/components/OneButton.vue';
import { computed, onMounted, onUnmounted, ref, watch } from 'vue';
import { NIcon, NQrCode } from 'naive-ui';
import {
  ArrowBackOutline,
  CheckmarkOutline,
  CopyOutline,
  DownloadOutline,
  QrCodeOutline,
} from '@vicons/ionicons5';
import { Film } from 'lucide-react';
import type { MediaItem } from '@/lib/media/messages';
import { useI18n } from '@/shared/i18n/engine';
const props = defineProps<{ item: MediaItem; downloading: boolean }>();
const { t } = useI18n();
const emit = defineEmits<{ close: []; download: [item: MediaItem] }>();
const container = ref<InstanceType<typeof window.HTMLElement>>();
const video = ref<InstanceType<typeof window.HTMLVideoElement>>();
const error = ref(false);
const showQr = ref(false);
const copied = ref(false);
const hasVideo = computed(
  () => !['image', 'json', 'embedded', 'subtitle'].includes(props.item.kind),
);
const name = computed(() => props.item.filename || props.item.title || props.item.url);
async function copyUrl() {
  try {
    await navigator.clipboard.writeText(props.item.url);
    copied.value = true;
  } catch {
    copied.value = false;
  }
}
let dispose: (() => Promise<void> | void) | undefined;
let revision = 0;
async function load() {
  const current = ++revision;
  const previous = dispose;
  dispose = undefined;
  await previous?.();
  if (current !== revision) return;
  error.value = false;
  const element = video.value;
  if (!element) return;
  element.removeAttribute('src');
  element.load();
  try {
    if (
      ['hls', 'dash'].includes(props.item.kind) &&
      !(props.item.kind === 'hls' && element.canPlayType('application/vnd.apple.mpegurl'))
    ) {
      const { default: shaka } = await import('shaka-player');
      if (current !== revision) return;
      shaka.polyfill.installAll();
      const player = new shaka.Player();
      dispose = () => player.destroy();
      player.addEventListener('error', () => {
        if (current === revision) error.value = true;
      });
      await player.attach(element);
      await player.load(props.item.url);
    } else if (/\.(?:flv|ts)(?:\?|$)/i.test(props.item.url)) {
      const { default: mpegts } = await import('mpegts.js');
      if (current !== revision) return;
      const player = mpegts.createPlayer(
        { type: /\.flv(?:\?|$)/i.test(props.item.url) ? 'flv' : 'mpegts', url: props.item.url },
        { enableWorker: false },
      );
      dispose = () => player.destroy();
      player.on(mpegts.Events.ERROR, () => {
        if (current === revision) error.value = true;
      });
      player.attachMediaElement(element);
      player.load();
    } else element.src = props.item.url;
    if (current === revision) void element.play().catch(() => undefined);
  } catch {
    if (current === revision) error.value = true;
  }
}
watch(() => props.item.id, load, { flush: 'post' });
onMounted(() => {
  void load();
  container.value?.focus();
});
onUnmounted(() => {
  revision++;
  video.value?.pause();
  video.value?.removeAttribute('src');
  video.value?.load();
  void dispose?.();
});
</script>
<template>
  <section
    ref="container"
    class="preview"
    tabindex="-1"
    :aria-label="t('resources_preview')"
    @keydown.esc.stop="emit('close')"
  >
    <header class="preview__header">
      <OneButton
        icon-only
        variant="ghost"
        :label="t('media_back')"
        :tooltip="t('media_back')"
        @click="emit('close')"
      >
        <template #icon
          ><NIcon><ArrowBackOutline /></NIcon
        ></template>
      </OneButton>
      <h2>{{ t('resources_preview') }}</h2>
      <OneButton
        variant="primary"
        :loading="downloading"
        :disabled="item.method !== 'GET'"
        @click="emit('download', item)"
      >
        <template #icon
          ><NIcon><DownloadOutline /></NIcon
        ></template>
        {{ t('media_download') }}
      </OneButton>
    </header>
    <div class="preview__stage">
      <video
        v-if="hasVideo"
        v-show="!error"
        ref="video"
        controls
        playsinline
        preload="metadata"
        @error="error = true"
      />
      <img
        v-else-if="item.kind === 'image' && !error"
        :src="item.url"
        :alt="name"
        @error="error = true"
      />
      <OneControl
        v-if="error || (!hasVideo && item.kind !== 'image')"
        role="status"
        :render="
          () => el(EmptyState, { icon: el(Film), title: t('resources_preview_unavailable') })
        "
      />
    </div>
    <h3 class="preview__name">{{ name }}</h3>
    <div class="preview__source">
      <OneControl
        class="preview__url"
        :render="
          () => el(Input, { value: item.url, readOnly: true, 'aria-label': t('resources_url') })
        "
      />
      <OneButton
        icon-only
        variant="secondary"
        :label="t('resources_copy')"
        :tooltip="t('resources_copy')"
        @click="copyUrl"
      >
        <template #icon
          ><NIcon><CheckmarkOutline v-if="copied" /><CopyOutline v-else /></NIcon
        ></template>
      </OneButton>
      <OneButton
        v-if="item.url.length < 1500"
        icon-only
        variant="secondary"
        label="QR"
        :aria-expanded="showQr"
        @click="showQr = !showQr"
      >
        <template #icon
          ><NIcon><QrCodeOutline /></NIcon
        ></template>
      </OneButton>
    </div>
    <div v-if="showQr" class="preview__qr"><NQrCode :value="item.url" :size="112" /></div>
  </section>
</template>

<style scoped>
.preview {
  display: grid;
  gap: 14px;
  min-width: 0;
  outline: none;
}
.preview__header,
.preview__source {
  display: flex;
  align-items: center;
  gap: 8px;
}
.preview__header h2 {
  flex: 1;
  margin: 0;
  font-size: 15px;
  font-weight: 650;
}
.preview__stage {
  display: grid;
  place-items: center;
  min-height: 128px;
  overflow: hidden;
  border-radius: 12px;
  background: var(--surface-subtle, var(--color-surface-container-low));
}
.preview__stage video,
.preview__stage img {
  display: block;
  inline-size: 100%;
  max-block-size: 340px;
  aspect-ratio: 16 / 9;
  object-fit: contain;
  background: #171717;
}
.preview__name {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  overflow-wrap: anywhere;
}
.preview__url {
  flex: 1;
  min-width: 0;
}
.preview__qr {
  justify-self: end;
}
</style>

<script setup lang="ts">
import { createElement as el } from 'react';
import { EmptyState, Select, Slider } from '@robert-stackflow/oneui';
import OneControl from '@/shared/components/OneControl.vue';
import OneButton from '@/shared/components/OneButton.vue';
import { computed, onUnmounted, ref, watch } from 'vue';
import { browser } from 'wxt/browser';
import { z } from '@/lib/validation';
import { PlayCircle } from 'lucide-react';
import { NIcon } from 'naive-ui';
import {
  BrowsersOutline,
  CameraOutline,
  ExpandOutline,
  Pause,
  Play,
  RepeatOutline,
  VolumeHighOutline,
  VolumeMuteOutline,
} from '@vicons/ionicons5';
import { useI18n } from '@/shared/i18n/engine';
import { usePolling } from '@/shared/use-polling';
import CollapsePanel from '@/shared/components/CollapsePanel.vue';
import type { PlayerCommandSchema } from '@/lib/media/player-controls';

const props = withDefaults(
  defineProps<{ tabId: number; active: boolean; showHeading?: boolean }>(),
  { showHeading: true },
);
const { t } = useI18n();
const PlayerSchema = z.object({
  id: z.number(),
  source: z.string(),
  paused: z.boolean(),
  duration: z.number(),
  time: z.number(),
  rate: z.number(),
  volume: z.number(),
  muted: z.boolean(),
  loop: z.boolean(),
  video: z.boolean(),
});
type Player = z.infer<typeof PlayerSchema> & { frameId: number };
const RATES = [0.5, 0.75, 1, 1.25, 1.5, 2];
const players = ref<Player[]>([]);
const selected = ref('');
const failed = ref(false);
/** Set while a slider sends its value; polling must not move the thumb back. */
let adjustment: ReturnType<typeof setTimeout> | undefined;
let settling = 0;
const current = computed(() =>
  players.value.find((player) => `${player.frameId}:${player.id}` === selected.value),
);
/** The last player shown, kept while its panel collapses. */
const shown = ref<Player>();
watch(current, (player) => {
  if (player) shown.value = player;
});
const rates = computed(() => {
  const rate = current.value?.rate ?? 1;
  return RATES.includes(rate) ? RATES : [...RATES, rate].sort((a, b) => a - b);
});

/** A readable name for a player: blob sources name only their page. */
function playerName(player: Player, index: number) {
  const raw = player.source.replace(/^blob:/, '');
  try {
    const url = new URL(raw);
    const file = player.source.startsWith('blob:')
      ? ''
      : decodeURIComponent(url.pathname.split('/').pop() ?? '');
    return `${index + 1}. ${file || url.hostname}`;
  } catch {
    return `${index + 1}. ${player.source || player.id}`;
  }
}
const options = computed(() =>
  players.value.map((player, index) => ({
    value: `${player.frameId}:${player.id}`,
    label: playerName(player, index),
  })),
);
function clock(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const whole = Math.floor(seconds);
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor((whole % 3600) / 60);
  const rest = String(whole % 60).padStart(2, '0');
  return hours ? `${hours}:${String(minutes).padStart(2, '0')}:${rest}` : `${minutes}:${rest}`;
}

async function refresh() {
  const response: unknown = await browser.runtime.sendMessage({
    type: 'MEDIA_PLAYER',
    tabId: props.tabId,
    command: { action: 'list' },
  });
  const frames = z
    .array(z.object({ frameId: z.number(), players: z.array(PlayerSchema) }))
    .safeParse(response);
  if (!frames.success) return false;
  if (Date.now() < settling) return true;
  players.value = frames.data.flatMap((frame) =>
    frame.players.map((player) => ({ ...player, frameId: frame.frameId })),
  );
  if (!current.value) {
    const first = players.value[0];
    selected.value = first ? `${first.frameId}:${first.id}` : '';
  }
  return true;
}
async function act(command: z.infer<typeof PlayerCommandSchema>) {
  failed.value = false;
  try {
    const response: unknown = await browser.runtime.sendMessage({
      type: 'MEDIA_PLAYER',
      tabId: props.tabId,
      frameId: current.value?.frameId,
      command,
    });
    if (response !== true) failed.value = true;
    settling = 0;
    await refresh();
  } catch {
    failed.value = true;
  }
}
function adjust(action: 'volume' | 'time', value: number) {
  const player = current.value;
  if (!player) return;
  player[action] = value;
  settling = Date.now() + 800;
  clearTimeout(adjustment);
  adjustment = setTimeout(() => {
    void act({ action, id: player.id, value });
  }, 80);
}

// The position moves while a player runs; the list follows it while the tools show.
const poller = usePolling({
  fn: () => refresh().catch(() => false),
  baseIntervalMs: 1000,
  maxIntervalMs: 8000,
});
watch(
  () => [props.active, props.tabId] as const,
  ([active]) => {
    clearTimeout(adjustment);
    poller.stop();
    if (active) poller.start();
    else void refresh().catch(() => undefined);
  },
  { immediate: true },
);
watch(selected, () => clearTimeout(adjustment));
onUnmounted(() => {
  poller.stop();
  clearTimeout(adjustment);
});
</script>
<template>
  <section class="player" :aria-label="t('resources_controls')">
    <header v-if="showHeading || current" class="player__head">
      <h3 v-if="showHeading" class="tool-title">{{ t('resources_controls') }}</h3>
      <OneControl
        v-if="players.length > 1"
        class="player__pick"
        :render="
          () =>
            el(Select, {
              label: t('resources_controls'),
              value: selected,
              options,
              onChange: (v) => (selected = v),
            })
        "
      />
      <span v-else-if="current" class="player__name">{{
        options[0]?.label.replace(/^1\. /, '')
      }}</span>
    </header>
    <OneControl
      v-if="!players.length"
      class="player__empty"
      :render="() => el(EmptyState, { icon: el(PlayCircle), title: t('resources_no_player') })"
    />
    <CollapsePanel :open="Boolean(current)">
      <div v-if="shown" class="player__body">
        <div class="timeline">
          <OneButton
            icon-only
            variant="primary"
            class="timeline__play"
            :label="t(shown.paused ? 'resources_play' : 'resources_pause')"
            @click="act({ action: shown.paused ? 'play' : 'pause', id: shown.id })"
          >
            <template #icon
              ><NIcon :size="19"><Play v-if="shown.paused" /><Pause v-else /></NIcon
            ></template>
          </OneButton>
          <div class="timeline__track">
            <OneControl
              v-if="shown.duration"
              class="timeline__seek"
              :render="
                () =>
                  el(Slider, {
                    label: t('resources_time'),
                    value: Math.min(shown!.duration, Math.round(shown!.time * 10) / 10),
                    min: 0,
                    max: shown!.duration,
                    step: 0.1,
                    onChange: (v) => adjust('time', v),
                  })
              "
            />
            <div class="timeline__clock">
              <span>{{ clock(shown.time) }}</span>
              <span v-if="shown.duration">{{ clock(shown.duration) }}</span>
            </div>
          </div>
        </div>
        <div class="player__adjust">
          <div class="player__volume">
            <OneButton
              icon-only
              variant="ghost"
              :label="t('resources_mute')"
              :aria-pressed="shown.muted"
              @click="act({ action: 'muted', id: shown.id, value: !shown.muted })"
            >
              <template #icon
                ><NIcon
                  ><VolumeMuteOutline v-if="shown.muted || !shown.volume" /><VolumeHighOutline
                    v-else /></NIcon
              ></template>
            </OneButton>
            <OneControl
              :render="
                () =>
                  el(Slider, {
                    label: t('resources_volume'),
                    value: shown!.muted ? 0 : Math.round(shown!.volume * 100),
                    min: 0,
                    max: 100,
                    step: 1,
                    suffix: '%',
                    onChange: (v) => adjust('volume', v / 100),
                  })
              "
            />
          </div>
          <div class="player__rate">
            <span>{{ t('resources_speed') }}</span>
            <OneControl
              :render="
                () =>
                  el(Select, {
                    label: t('resources_speed'),
                    value: String(shown!.rate),
                    options: rates.map((rate) => ({ value: String(rate), label: rate + '×' })),
                    onChange: (v) => act({ action: 'rate', id: shown!.id, value: Number(v) }),
                  })
              "
            />
          </div>
        </div>
        <div class="player__tools">
          <OneButton
            v-for="tool in [
              {
                key: 'loop',
                icon: RepeatOutline,
                label: t('resources_loop'),
                on: shown.loop,
                run: () => act({ action: 'loop', id: shown!.id, value: !shown!.loop }),
              },
              ...(shown.video
                ? [
                    {
                      key: 'pip',
                      icon: BrowsersOutline,
                      label: t('resources_pip'),
                      on: false,
                      run: () => act({ action: 'pip', id: shown!.id }),
                    },
                    {
                      key: 'fullscreen',
                      icon: ExpandOutline,
                      label: t('resources_fullscreen'),
                      on: false,
                      run: () => act({ action: 'fullscreen', id: shown!.id }),
                    },
                    {
                      key: 'screenshot',
                      icon: CameraOutline,
                      label: t('resources_screenshot'),
                      on: false,
                      run: () => act({ action: 'screenshot', id: shown!.id }),
                    },
                  ]
                : []),
            ]"
            :key="tool.key"
            icon-only
            :class="{ 'transport__tool--on': tool.on }"
            :label="tool.label"
            :aria-pressed="tool.key === 'loop' ? tool.on : undefined"
            @click="tool.run()"
            variant="ghost"
          >
            <template #icon
              ><NIcon><component :is="tool.icon" /></NIcon
            ></template>
          </OneButton>
        </div>
        <p v-if="failed" class="player__failed" role="status">{{ t('media_unsupported') }}</p>
      </div>
    </CollapsePanel>
  </section>
</template>

<style scoped>
.player,
.player__body {
  display: grid;
  gap: 14px;
  min-width: 0;
}
.player__head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
}
.tool-title {
  margin: 0;
  font-size: 14px;
  font-weight: 650;
}
.player__pick,
.player__name {
  margin-inline-start: auto;
  max-width: 100%;
  min-width: 0;
}
.player__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--muted);
  font-size: 12px;
}
.player__empty {
  padding-block: 10px;
}
.timeline {
  display: grid;
  align-items: center;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 12px;
  padding: 14px;
  border-radius: 12px;
  background: var(--surface-subtle, var(--color-surface-container-low));
}
.timeline__track {
  min-width: 0;
}
.timeline__seek :deep(label) {
  position: absolute;
  inline-size: 1px;
  block-size: 1px;
  overflow: hidden;
  clip-path: inset(50%);
  white-space: nowrap;
}
.timeline__clock {
  display: flex;
  justify-content: space-between;
  gap: 6px;
  color: var(--muted);
  font-size: 12px;
  font-variant-numeric: tabular-nums;
}
.player__adjust {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(64px, max-content);
  align-items: end;
  gap: 12px;
}
.player__volume {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: end;
  gap: 8px;
}
.player__rate {
  display: grid;
  gap: 4px;
  color: var(--muted);
  font-size: 12px;
}
.player__tools {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  border-top: 1px solid var(--line);
  padding-top: 8px;
}
.player__tools :deep(.transport__tool--on) {
  background: var(--surface-subtle, var(--color-surface-container-low));
}
.player__failed {
  margin: 0;
  color: var(--danger);
  font-size: 12px;
}
</style>

<script lang="ts" setup>
/** Popup task list with transfer controls and shortcuts to downloaded files. */
import { computed } from 'vue';
import { createElement as el } from 'react';
import { EmptyState, IconButton } from '@robert-stackflow/oneui';
import {
  CircleCheck,
  Download,
  ExternalLink,
  FolderOpen,
  Pause,
  Play,
  Trash2,
  type LucideIcon,
} from 'lucide-react';
import { fileAppearance } from '@task-ui/fileAppearance';
import OneControl from '@/shared/components/OneControl.vue';
import type { DesktopTask } from '@/lib/api';
import { formatBytes, formatSpeed } from '@/lib/format';
import { useI18n } from '@/shared/i18n/engine';

type TaskAction = { id: string; icon: LucideIcon; label: string; run(): void };

const props = defineProps<{
  tasks: DesktopTask[];
  /** Faster runs on another machine, whose folders cannot be shown here. */
  remote?: boolean;
  canRemove?: boolean;
  confirmRemoval?: boolean;
  activeRemoval?: string;
  removing?: boolean;
}>();
const emit = defineEmits<{
  pause: [gid: string];
  resume: [gid: string];
  reveal: [gid: string];
  open: [gid: string];
  remove: [task: DesktopTask, anchor: globalThis.HTMLButtonElement];
}>();
const { t: i18n } = useI18n();

const rows = computed(() =>
  props.tasks.map((task) => ({
    task,
    mark: fileAppearance(task.name),
    detail: detail(task),
    percent: percent(task),
    transferring: ['active', 'waiting', 'paused'].includes(task.status),
    actions: actions(task),
  })),
);

function actions(task: DesktopTask): TaskAction[] {
  const { gid, status, canOpen } = task;
  const result: TaskAction[] = [];
  if (status === 'active' || status === 'waiting') {
    result.push({
      id: 'pause',
      icon: Pause,
      label: i18n('popup_task_pause', 'Pause'),
      run: () => emit('pause', gid),
    });
  } else if (status === 'paused') {
    result.push({
      id: 'resume',
      icon: Play,
      label: i18n('popup_task_resume', 'Resume'),
      run: () => emit('resume', gid),
    });
  }
  if (!props.remote && canOpen) {
    result.push({
      id: 'open',
      icon: ExternalLink,
      label: i18n('resources_open_file', 'Open file'),
      run: () => emit('open', gid),
    });
  }
  if (!props.remote && (status === 'complete' || canOpen)) {
    result.push({
      id: 'reveal',
      icon: FolderOpen,
      label: i18n('popup_task_reveal', 'Show in folder'),
      run: () => emit('reveal', gid),
    });
  }
  return result;
}

function percent(task: DesktopTask): number {
  const total = parseInt(task.totalLength, 10);
  const done = parseInt(task.completedLength, 10);
  if (task.status === 'complete') return 100;
  if (!(total > 0) || !(done > 0)) return 0;
  return Math.min(100, (done / total) * 100);
}

function progress(task: DesktopTask): string {
  const total = parseInt(task.totalLength, 10);
  const done = formatBytes(task.completedLength);
  return total > 0 ? `${done} / ${formatBytes(total)}` : done;
}

function detail(task: DesktopTask): string {
  switch (task.status) {
    case 'active':
      return progress(task);
    case 'waiting':
      return `${i18n('popup_task_waiting', 'Waiting')} · ${progress(task)}`;
    case 'paused':
      return `${i18n('popup_task_paused', 'Paused')} · ${progress(task)}`;
    case 'complete':
      return formatBytes(task.totalLength);
    default:
      return task.errorMessage || i18n('popup_task_failed', 'Failed');
  }
}
</script>
<template>
  <ul v-if="rows.length" class="task-list">
    <li v-for="row in rows" :key="row.task.gid" class="task-row">
      <OneControl
        aria-hidden="true"
        class="file-mark"
        :data-file-kind="row.mark.kind"
        :render="() => el(row.mark.icon, { size: 21, strokeWidth: 1.65 })"
      />
      <div class="task-copy">
        <strong :title="row.task.name">{{ row.task.name }}</strong>
        <div class="task-detail">
          <div class="task-meta">
            <template v-if="row.task.status === 'complete'"
              ><OneControl
                class="done-icon"
                :render="() => el(CircleCheck, { size: 12 })"
              /><span>{{ i18n('popup_stat_stopped') }}</span
              ><span aria-hidden="true">·</span></template
            >
            <span :title="row.detail">{{ row.detail }}</span>
          </div>
          <span v-if="row.task.status === 'active'" class="task-rate">{{
            formatSpeed(row.task.downloadSpeed)
          }}</span>
        </div>
        <div
          class="task-progress task-transfer-progress"
          :data-status="row.task.status"
          :class="{ 'task-progress--reserved': !row.transferring }"
          :role="row.transferring ? 'progressbar' : undefined"
          :aria-label="row.transferring ? row.task.name : undefined"
          :aria-valuenow="row.transferring ? Math.round(row.percent) : undefined"
        >
          <template v-if="row.transferring">
            <span
              v-for="(piece, index) in row.task.pieceProgress"
              :key="index"
              class="progress-piece"
              :style="{ '--piece-fill': piece + '%' }"
            />
            <span
              v-if="!row.task.pieceProgress?.length"
              class="progress-piece"
              :style="{ '--piece-fill': row.percent + '%' }"
            />
          </template>
        </div>
      </div>
      <div class="task-actions">
        <OneControl
          v-for="action in row.actions"
          :key="action.id"
          :render="
            () =>
              el(
                IconButton,
                { label: action.label, size: 'small', onClick: action.run },
                el(action.icon, { size: 16 }),
              )
          "
        />
        <OneControl
          v-if="canRemove"
          :render="
            () =>
              el(
                IconButton,
                {
                  label: i18n('popup_remove_task'),
                  size: 'small',
                  disabled: removing,
                  'aria-haspopup': confirmRemoval ? 'dialog' : undefined,
                  'aria-expanded': confirmRemoval ? activeRemoval === row.task.gid : undefined,
                  'aria-controls':
                    activeRemoval === row.task.gid ? 'popup-task-removal' : undefined,
                  onClick: (event) => emit('remove', row.task, event.currentTarget),
                },
                el(Trash2, { size: 15 }),
              )
          "
        />
      </div>
    </li>
  </ul>
  <OneControl
    v-else
    class="popup-placeholder"
    :render="() => el(EmptyState, { icon: el(Download), title: i18n('popup_tasks_empty') })"
  />
</template>
<style scoped>
.task-list {
  list-style: none;
  padding: 0;
  margin: 0;
}
.task-row {
  display: grid;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 10px;
  margin-inline: var(--popup-inset);
  padding-block: 13px;
}
.task-actions {
  display: flex;
  min-width: 32px;
  justify-content: flex-end;
  gap: 2px;
}
.task-row + .task-row {
  border-top: 1px solid var(--line);
}
.file-mark {
  display: grid;
  place-items: center;
  height: 36px;
  border-radius: 10px;
}
.task-copy {
  display: grid;
  grid-template-rows: 19px 16px 5px;
  gap: 4px;
  min-width: 0;
}
.task-detail {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}
.task-copy strong,
.task-meta span:last-child {
  overflow: hidden;
  white-space: nowrap;
  text-overflow: ellipsis;
}
.task-copy strong {
  font-size: 13px;
  font-weight: 600;
}
.task-meta {
  display: flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  color: var(--muted);
  line-height: 1.4;
  min-width: 0;
}
.task-rate {
  color: var(--fg);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.task-progress {
  display: flex;
  gap: 2px;
  overflow: hidden;
  border-radius: 3px;
}
.task-progress--reserved {
  visibility: hidden;
}
.progress-piece {
  flex: 1 1 0;
  background: linear-gradient(
    to var(--progress-direction, right),
    var(--task-progress-color) var(--piece-fill),
    var(--soft) var(--piece-fill)
  );
}
.task-progress:dir(rtl) {
  --progress-direction: left;
}
.done-icon {
  display: flex;
  color: var(--success);
}
</style>

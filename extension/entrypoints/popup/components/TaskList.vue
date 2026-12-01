<script lang="ts" setup>
/** Popup task list: progress of each download with pause, resume and show-in-folder. */
import { computed } from 'vue';
import { createElement as el } from 'react';
import { EmptyState, IconButton, Progress } from '@robert-stackflow/oneui';
import {
  Archive,
  AppWindow,
  CircleCheck,
  CodeXml,
  Download,
  File,
  Film,
  FolderOpen,
  Pause,
  Play,
  type LucideIcon,
} from 'lucide-react';
import OneControl from '@/shared/components/OneControl.vue';
import type { DesktopTask } from '@/lib/api';
import { formatBytes, formatSpeed } from '@/lib/format';
import { useI18n } from '@/shared/i18n/engine';

type TaskEvent = 'pause' | 'resume' | 'reveal';

const props = defineProps<{
  tasks: DesktopTask[];
  /** Faster runs on another machine, whose folders cannot be shown here. */
  remote?: boolean;
}>();
const emit = defineEmits<{ pause: [gid: string]; resume: [gid: string]; reveal: [gid: string] }>();
const { t: i18n } = useI18n();

const rows = computed(() =>
  props.tasks.map((task) => ({
    task,
    mark: fileMark(task.name),
    detail: detail(task),
    percent: percent(task),
    action: action(task),
  })),
);

function action(task: DesktopTask): { event: TaskEvent; icon: LucideIcon; label: string } | null {
  switch (task.status) {
    case 'active':
    case 'waiting':
      return { event: 'pause', icon: Pause, label: i18n('popup_task_pause', 'Pause') };
    case 'paused':
      return { event: 'resume', icon: Play, label: i18n('popup_task_resume', 'Resume') };
    case 'complete':
      if (props.remote) return null;
      return {
        event: 'reveal',
        icon: FolderOpen,
        label: i18n('popup_task_reveal', 'Show in folder'),
      };
    default:
      return null;
  }
}

function run(event: TaskEvent, gid: string): void {
  if (event === 'pause') emit('pause', gid);
  else if (event === 'resume') emit('resume', gid);
  else emit('reveal', gid);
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
      return `${progress(task)} · ${formatSpeed(task.downloadSpeed)}`;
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
function fileMark(name: string) {
  const suffix = name.split('.').pop()?.toLowerCase() || '';
  if (['html', 'htm', 'json', 'js', 'css', 'xml'].includes(suffix))
    return { icon: CodeXml, tone: 'code' };
  if (['zip', '7z', 'rar', 'gz', 'tar'].includes(suffix)) return { icon: Archive, tone: 'archive' };
  if (['exe', 'msi', 'apk', 'dmg'].includes(suffix)) return { icon: AppWindow, tone: 'app' };
  if (['mp4', 'mkv', 'webm', 'mov'].includes(suffix)) return { icon: Film, tone: 'media' };
  return { icon: File, tone: 'file' };
}
</script>
<template>
  <ul v-if="rows.length" class="task-list">
    <li v-for="row in rows" :key="row.task.gid" class="task-row">
      <OneControl
        aria-hidden="true"
        class="file-mark"
        :data-tone="row.mark.tone"
        :render="() => el(row.mark.icon, { size: 19 })"
      />
      <div class="task-copy">
        <strong :title="row.task.name">{{ row.task.name }}</strong>
        <div class="task-meta">
          <template v-if="row.task.status === 'complete'"
            ><OneControl class="done-icon" :render="() => el(CircleCheck, { size: 12 })" /><span>{{
              i18n('popup_stat_stopped')
            }}</span
            ><span aria-hidden="true">·</span></template
          >
          <span :title="row.detail">{{ row.detail }}</span>
        </div>
        <OneControl
          v-if="row.task.status === 'active'"
          :render="() => el(Progress, { value: row.percent, label: row.task.name })"
        />
      </div>
      <OneControl
        v-if="row.action"
        :render="
          () =>
            row.action &&
            el(
              IconButton,
              {
                label: row.action.label,
                size: 'small',
                onClick: () => row.action && run(row.action.event, row.task.gid),
              },
              el(row.action.icon, { size: 16 }),
            )
        "
      />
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
.task-row + .task-row {
  border-top: 1px solid var(--line);
}
.file-mark {
  display: grid;
  place-items: center;
  height: 36px;
  border-radius: 10px;
  background: var(--soft);
  color: var(--muted);
}
.file-mark[data-tone='code'] {
  color: light-dark(#995427, #e7a779);
  background: light-dark(#faeee3, #3c2c23);
}
.file-mark[data-tone='app'],
.file-mark[data-tone='archive'] {
  color: light-dark(#59558e, #b8b4ec);
  background: light-dark(#edecf8, #302e41);
}
.file-mark[data-tone='media'] {
  color: light-dark(#396c69, #9acdc6);
  background: light-dark(#e6f1ed, #253b38);
}
.task-copy {
  display: grid;
  gap: 4px;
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
}
.done-icon {
  display: flex;
  color: var(--success);
}
</style>

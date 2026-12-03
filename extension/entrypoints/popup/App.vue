<script lang="ts" setup>
/**
 * Popup root: connection status, live speed/task dashboard, quick actions.
 *
 * Data flows from the desktop HTTP API via visibility-aware polling with
 * exponential backoff. Theme, locale, and settings sync live through
 * browser.storage.onChanged.
 */
import { computed, onMounted, onUnmounted, provide, ref, shallowRef, watch } from 'vue';
import { browser } from 'wxt/browser';
import { NConfigProvider, NIcon } from 'naive-ui';
import { AlertCircleOutline } from '@vicons/ionicons5';
import {
  DesktopApiClient,
  checkConnection,
  taskRemovalActions,
  type DesktopIdentity,
  type DesktopTask,
  type StatResponse,
  type TaskRemovalAction,
  type TaskRemovalChoice,
  type TaskRemovalPolicy,
} from '@/lib/api';
import { legacyDesktopName } from '@/lib/legacy';
import LegacyDesktopNotice from '@/shared/components/LegacyDesktopNotice.vue';
import UnsupportedDesktop from '@/shared/components/UnsupportedDesktop.vue';
import {
  loadDesktopMemory,
  loadSnapshot,
  rememberDesktop,
  updateDesktopMemory,
  updateSettings,
  updateMediaSettings,
} from '@/lib/storage';
import {
  isActivationErrorCode,
  parseDesktopActionResponse,
  type DesktopAction,
  type DesktopActionResponse,
} from '@/lib/desktop';
import {
  DEFAULT_CONNECTION_CONFIG,
  isLocalApiHost,
  parseConnectionConfig,
  parseDesktopMemory,
  parseDownloadSettings,
  parseUiPrefs,
} from '@/lib/schema';
import { usePolling } from '@/shared/use-polling';
import { useAppTheme } from '@/shared/theme';
import { createI18n, I18N_KEY, useNaiveLocale } from '@/shared/i18n/engine';

import PopupHeader from './components/PopupHeader.vue';
import StatDashboard from './components/StatDashboard.vue';
import TaskList from './components/TaskList.vue';
import TaskRemovalPopover from './components/TaskRemovalPopover.vue';
import MediaPanel from './components/MediaPanel.vue';
import { createElement as el } from 'react';
import OneControl from '@/shared/components/OneControl.vue';
import { provideExtensionToasts } from '@/shared/toasts';
import {
  Power,
  ArrowUpRight,
  ArrowDownToLine,
  ScanLine,
  Pause,
  Play,
  Rocket,
  Trash2,
} from 'lucide-react';
import { IconButton, Button, BlockedTab, Spinner } from '@robert-stackflow/oneui';
import { usePopupNavigation } from './use-navigation';

// ─── i18n + Theme ───────────────────────────────────────

const i18nCtx = createI18n('auto', { localeApi: browser.i18n });
provide(I18N_KEY, i18nCtx);
const { t: i18n, tSub: i18nSub, effectiveLocale } = i18nCtx;
const { naiveLocale, naiveDateLocale } = useNaiveLocale(effectiveLocale);
const theme = useAppTheme();
const { toast, renderToasts } = provideExtensionToasts();

// ─── State ──────────────────────────────────────────────

type PopupPhase = 'initializing' | 'disconnected' | 'launching' | 'connected' | 'failed';

const phase = ref<PopupPhase>('initializing');
const version = ref<string | null>(null);
const errorType = ref<string | null>(null);
/** The connected desktop; older ones lack the task list. */
const desktop = ref<DesktopIdentity | null>(null);
const legacyDesktop = computed(() => desktop.value && legacyDesktopName(desktop.value));
/** The older desktop whose update notice was closed; a different one shows it again. */
const noticeDismissed = ref<string | null>(null);
const openLink = ref(false);
/** The last start failed before the desktop could even be reached. */
const activationFailed = ref(false);
const connectionPort = ref(DEFAULT_CONNECTION_CONFIG.port);
const remoteDesktop = ref(false);
const globalStat = ref<StatResponse | null>(null);
const removalPolicy = ref<TaskRemovalPolicy>();
const removal = shallowRef<{
  task: DesktopTask | null;
  anchor: { current: globalThis.HTMLButtonElement };
  action: TaskRemovalAction;
  actions: readonly TaskRemovalAction[];
  legacyPermanent?: boolean;
}>();
const removalOpen = ref(false);
const removing = ref(false);
const tasks = ref<DesktopTask[]>([]);
const enabled = ref(true);
const mediaEnabled = ref(true);
const switchBusy = ref(false);
const switchLabel = computed(() =>
  i18n(view.value === 'media' ? 'media_discover' : 'options_enabled_label'),
);
const opening = ref(false);
const checking = ref(false);
const { view, count: resourceCount, ready: navigationReady } = usePopupNavigation();
watch(view, closeRemoval);
const settingsReady = ref(false);
/** The popup opens once the first check settles, so it does not reshape right away. */
const firstCheckDone = ref(false);
/** The media tab mounts on first visit and then stays alive. */
const mediaVisited = ref(false);
watch(
  view,
  (value) => {
    if (value === 'media') mediaVisited.value = true;
  },
  { immediate: true },
);
// Older desktops report counts only; their waiting tasks include paused ones.
const canPauseAll = computed(() =>
  legacyDesktop.value
    ? Number(globalStat.value?.numActive) > 0
    : tasks.value.some((task) => task.status === 'active' || task.status === 'waiting'),
);
const canResumeAll = computed(() =>
  legacyDesktop.value
    ? !canPauseAll.value && Number(globalStat.value?.numWaiting) > 0
    : tasks.value.some((task) => task.status === 'paused'),
);
const apiClient = new DesktopApiClient({ ...DEFAULT_CONNECTION_CONFIG });
let stopPolling: (() => void) | null = null;
let stopStorageListener: (() => void) | null = null;
let connectionRevision = 0;

// ─── Data Fetching ──────────────────────────────────────

async function fetchData(): Promise<boolean> {
  const revision = connectionRevision;
  try {
    const result = await checkConnection(apiClient);
    if (revision !== connectionRevision) return false;
    version.value = result.version;
    errorType.value = result.status === 'disconnected' ? result.error : null;
    if (result.status === 'connected') {
      const { status: _status, stat, ...identity } = result;
      desktop.value = identity;
      void rememberDesktop(identity).catch(() => undefined);
      globalStat.value = stat;
      phase.value = 'connected';
      await refreshTasks();
      return true;
    }
    desktop.value = null;
    if (phase.value !== 'launching' && phase.value !== 'failed') {
      phase.value = 'disconnected';
    }
    return false;
  } catch {
    if (revision !== connectionRevision) return false;
    if (phase.value !== 'launching' && phase.value !== 'failed') phase.value = 'disconnected';
    return false;
  }
}

/** How long a clicked pause or resume shows before the desktop confirms it. */
const PENDING_STATUS_MS = 3000;

/**
 * Statuses shown from a click until the desktop reports a change, so the
 * icon swaps at once and polls in between cannot flip it back.
 */
const pendingStatus = new Map<string, { from: string; to: string; until: number }>();
const controlling = new Set<string>();

function applyPending(list: DesktopTask[]): DesktopTask[] {
  return list.map((task) => {
    const pending = pendingStatus.get(task.gid);
    if (!pending) return task;
    if (task.status !== pending.from || Date.now() > pending.until) {
      pendingStatus.delete(task.gid);
      return task;
    }
    return { ...task, status: pending.to };
  });
}

/** Keeps the last list when the desktop is briefly busy. */
async function refreshTasks(): Promise<void> {
  const revision = connectionRevision;
  if (legacyDesktop.value) {
    tasks.value = [];
    removalPolicy.value = undefined;
    return;
  }
  try {
    const result = await apiClient.getTasks();
    if (revision !== connectionRevision) return;
    tasks.value = applyPending(result.tasks);
    removalPolicy.value = result.removal;
    const gid = removal.value?.task?.gid;
    if (!result.removal || (gid && !result.tasks.some((task) => task.gid === gid))) closeRemoval();
  } catch {
    // The next poll retries.
  }
}

// ─── Actions ────────────────────────────────────────────

const hasFinishedTasks = computed(() =>
  tasks.value.some(({ status }) => ['complete', 'error', 'removed'].includes(status)),
);

function closeRemoval() {
  removalOpen.value = false;
}

function requestRemoval(task: DesktopTask | null, anchor: globalThis.HTMLButtonElement) {
  const policy = removalPolicy.value;
  if (!policy || removing.value) return;
  if (removalOpen.value && removal.value?.anchor.current === anchor) {
    closeRemoval();
    return;
  }
  if (task && !policy.confirm) {
    closeRemoval();
    void removeTask(task);
    return;
  }
  const legacyFileAction = policy.permanent ? 'permanent' : 'trash';
  removal.value = {
    task,
    anchor: { current: anchor },
    action: policy.action ?? (policy.deleteFiles ? legacyFileAction : 'record'),
    actions: policy.action ? taskRemovalActions : ['record', legacyFileAction],
    legacyPermanent: policy.action ? undefined : policy.permanent,
  };
  removalOpen.value = true;
}

function chooseRemoval(action: TaskRemovalAction) {
  if (removal.value) removal.value = { ...removal.value, action };
}

async function removeTask(task: DesktopTask | null, choice?: TaskRemovalChoice) {
  if (removing.value) return;
  removing.value = true;
  try {
    if (task) await apiClient.removeTask(task.gid, choice);
    else await apiClient.clearFinishedTasks();
  } catch (error) {
    const detail = error instanceof Error ? error.message : '';
    toast.error([i18n('popup_remove_failed'), detail].filter(Boolean).join(' · '));
  } finally {
    closeRemoval();
    removing.value = false;
    void browser.runtime.sendMessage({ type: 'REFRESH_DOWNLOAD_BADGE' }).catch(() => undefined);
    await refreshTasks();
  }
}

function confirmRemoval() {
  const request = removal.value;
  if (!request || !removalOpen.value) return;
  const choice =
    request.legacyPermanent === undefined
      ? request.action
      : { deleteFiles: request.action !== 'record', permanent: request.legacyPermanent };
  void removeTask(request.task, choice);
}

async function controlTask(gid: string, action: 'pause' | 'resume'): Promise<void> {
  if (controlling.has(gid)) return;
  controlling.add(gid);
  const task = tasks.value.find((candidate) => candidate.gid === gid);
  if (task) {
    // A resumed task queues first; the desktop reports when it starts.
    const to = action === 'pause' ? 'paused' : 'waiting';
    pendingStatus.set(gid, { from: task.status, to, until: Date.now() + PENDING_STATUS_MS });
    tasks.value = applyPending(tasks.value);
  }
  try {
    if (action === 'pause') await apiClient.pauseTask(gid);
    else await apiClient.resumeTask(gid);
  } catch {
    // The list shows the state the desktop reports next.
    pendingStatus.delete(gid);
  } finally {
    controlling.delete(gid);
  }
  void browser.runtime.sendMessage({ type: 'REFRESH_DOWNLOAD_BADGE' }).catch(() => undefined);
  await refreshTasks();
}

async function showTaskContent(gid: string, action: 'open' | 'reveal'): Promise<void> {
  if (remoteDesktop.value || controlling.has(gid)) return;
  controlling.add(gid);
  try {
    if (action === 'open') await apiClient.openTask(gid);
    else await apiClient.revealTask(gid);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : i18n('popup_task_failed'));
  } finally {
    controlling.delete(gid);
  }
}

async function pauseAll(): Promise<void> {
  await sendBackgroundCommand('PAUSE_ALL');
  await fetchData();
}

async function resumeAll(): Promise<void> {
  await sendBackgroundCommand('RESUME_ALL');
  await fetchData();
}

async function openConnectionSettings() {
  const url = browser.runtime.getURL('/options.html') + '#connection';
  const tabs = await browser.tabs.query({ url: browser.runtime.getURL('/options.html') + '*' });
  const tab = tabs[0];
  if (tab?.id !== undefined) {
    await browser.tabs.update(tab.id, { active: true, url });
    await browser.windows.update(tab.windowId, { focused: true });
  } else await browser.tabs.create({ url });
}
function openSettings(): void {
  void browser.runtime.openOptionsPage();
}

async function launchApp(): Promise<void> {
  phase.value = 'launching';
  activationFailed.value = false;
  try {
    const response = await sendDesktopAction('START_DESKTOP');
    if (!response.ok) {
      if (response.error === 'ApiCompatibilityError' || response.error.startsWith('ApiEngine'))
        errorType.value = response.error;
      activationFailed.value = isActivationErrorCode(response.error);
      phase.value = 'failed';
      return;
    }
    if (!(await fetchData())) phase.value = 'failed';
  } catch {
    phase.value = 'failed';
  }
}

function dismissNotice(): void {
  noticeDismissed.value = legacyDesktop.value;
  void updateDesktopMemory({ noticeDismissed: noticeDismissed.value }).catch(() => undefined);
}

/** Allows starting through the desktop's link, then tries again. */
async function launchThroughLink(): Promise<void> {
  try {
    const { settings } = await loadSnapshot();
    await updateSettings({
      desktopUnavailable: { ...settings.desktopUnavailable, openLink: true },
    });
  } catch {
    return;
  }
  openLink.value = true;
  await launchApp();
}

async function checkAgain(): Promise<void> {
  if (checking.value) return;
  checking.value = true;
  try {
    await fetchData();
  } finally {
    checking.value = false;
  }
}

async function openApp(): Promise<void> {
  opening.value = true;
  try {
    await sendDesktopAction('OPEN_DESKTOP');
  } finally {
    opening.value = false;
  }
}

async function sendDesktopAction(type: DesktopAction): Promise<DesktopActionResponse> {
  return parseDesktopActionResponse(await browser.runtime.sendMessage({ type }));
}

async function sendBackgroundCommand(type: 'PAUSE_ALL' | 'RESUME_ALL'): Promise<boolean> {
  const response: unknown = await browser.runtime.sendMessage({ type });
  return (
    response !== null && typeof response === 'object' && 'ok' in response && response.ok === true
  );
}

async function toggleCurrentSetting(next: boolean) {
  if (switchBusy.value) return;
  const media = view.value === 'media';
  const setting = media ? mediaEnabled : enabled;
  const previous = setting.value;
  setting.value = next;
  switchBusy.value = true;
  try {
    if (media) await updateMediaSettings({ enabled: next });
    else await updateSettings({ enabled: next });
  } catch {
    setting.value = previous;
  } finally {
    switchBusy.value = false;
  }
}

// ─── Live Sync ──────────────────────────────────────────

function bindStorageChanges(): void {
  const listener: Parameters<typeof browser.storage.local.onChanged.addListener>[0] = (changes) => {
    if (changes.settings?.newValue) {
      const settings = parseDownloadSettings(changes.settings.newValue);
      enabled.value = settings.enabled;
      mediaEnabled.value = settings.mediaDiscovery.enabled;
      openLink.value = settings.desktopUnavailable.openLink;
    }
    if (changes.connection?.newValue) {
      connectionRevision++;
      removal.value = undefined;
      closeRemoval();
      removalPolicy.value = undefined;
      tasks.value = [];
      const connection = parseConnectionConfig(changes.connection.newValue);
      connectionPort.value = connection.port;
      remoteDesktop.value = !isLocalApiHost(connection.host);
      apiClient.updateConfig(connection);
      void fetchData();
    }
    if (changes.desktop?.newValue) {
      noticeDismissed.value = parseDesktopMemory(changes.desktop.newValue).noticeDismissed;
    }
    if (changes.uiPrefs?.newValue) {
      const prefs = parseUiPrefs(changes.uiPrefs.newValue);
      theme.setMode(prefs.theme);
      i18nCtx.setLocale(prefs.locale);
    }
  };

  browser.storage.local.onChanged.addListener(listener);
  stopStorageListener = () => browser.storage.local.onChanged.removeListener(listener);
}

// ─── Lifecycle ──────────────────────────────────────────

onMounted(async () => {
  void browser.runtime.sendMessage({ type: 'REFRESH_DOWNLOAD_BADGE' }).catch(() => undefined);
  const [data, memory] = await Promise.all([loadSnapshot(), loadDesktopMemory()]);
  noticeDismissed.value = memory.noticeDismissed;
  enabled.value = data.settings.enabled;
  mediaEnabled.value = data.settings.mediaDiscovery.enabled;
  openLink.value = data.settings.desktopUnavailable.openLink;
  theme.setMode(data.uiPrefs.theme);
  i18nCtx.setLocale(data.uiPrefs.locale);
  connectionPort.value = data.connection.port;
  remoteDesktop.value = !isLocalApiHost(data.connection.host);
  apiClient.updateConfig(data.connection);
  bindStorageChanges();
  settingsReady.value = true;

  // A desktop that is slow to answer shows the checking state after a second.
  setTimeout(() => (firstCheckDone.value = true), 1000);
  const poller = usePolling({
    fn: () => fetchData().finally(() => (firstCheckDone.value = true)),
    baseIntervalMs: 500,
    maxIntervalMs: 5000,
  });
  poller.start();
  stopPolling = () => poller.stop();
});

onUnmounted(() => {
  stopPolling?.();
  stopStorageListener?.();
});
</script>

<template>
  <NConfigProvider
    :theme="theme.naiveTheme.value"
    :theme-overrides="theme.themeOverrides.value"
    :locale="naiveLocale"
    :date-locale="naiveDateLocale"
    inline-theme-disabled
  >
    <OneControl :render="renderToasts" />
    <TaskRemovalPopover
      v-if="removal"
      :open="removalOpen"
      :anchor="removal.anchor"
      :task-name="removal.task?.name ?? null"
      :action="removal.action"
      :actions="removal.actions"
      :busy="removing"
      @update:action="chooseRemoval"
      @close="closeRemoval"
      @confirm="confirmRemoval"
    />
    <div class="popup-root" :dir="['ar', 'fa'].includes(effectiveLocale) ? 'rtl' : 'ltr'">
      <div class="popup-content">
        <div
          v-if="!settingsReady || !navigationReady || !firstCheckDone"
          class="popup-skeleton"
          aria-busy="true"
        >
          <OneControl
            :render="() => el(Spinner, { size: 20, label: i18n('popup_status_checking') })"
          />
        </div>

        <template v-else>
          <PopupHeader
            :status="
              phase === 'initializing'
                ? 'checking'
                : phase === 'connected'
                  ? 'connected'
                  : phase === 'launching'
                    ? 'launching'
                    : 'disconnected'
            "
            :version="version"
            @settings="openSettings"
          >
            <div v-if="phase === 'connected' && view !== 'media'" class="bulk-controls">
              <OneControl
                :render="
                  () =>
                    el(
                      IconButton,
                      {
                        size: 'small',
                        label: i18n('popup_action_resume_all'),
                        disabled: !enabled || !canResumeAll,
                        onClick: resumeAll,
                      },
                      el(Play, { size: 15 }),
                    )
                "
              />
              <OneControl
                :render="
                  () =>
                    el(
                      IconButton,
                      {
                        size: 'small',
                        label: i18n('popup_action_pause_all'),
                        disabled: !enabled || !canPauseAll,
                        onClick: pauseAll,
                      },
                      el(Pause, { size: 15 }),
                    )
                "
              />
              <OneControl
                v-if="removalPolicy"
                :render="
                  () =>
                    el(
                      IconButton,
                      {
                        size: 'small',
                        label: i18n('popup_clear_finished'),
                        disabled: !hasFinishedTasks || removing,
                        'aria-haspopup': 'dialog',
                        'aria-expanded': removalOpen && removal?.task === null,
                        'aria-controls':
                          removalOpen && removal?.task === null ? 'popup-task-removal' : undefined,
                        onClick: (event) => requestRemoval(null, event.currentTarget),
                      },
                      el(Trash2, { size: 15 }),
                    )
                "
              />
            </div>
            <OneControl
              class="header-toggle"
              :render="
                () =>
                  el(
                    IconButton,
                    {
                      id: 'popup-enabled',
                      size: 'small',
                      label: switchLabel,
                      'aria-pressed': view === 'media' ? mediaEnabled : enabled,
                      disabled: switchBusy,
                      onClick: () =>
                        toggleCurrentSetting(!(view === 'media' ? mediaEnabled : enabled)),
                    },
                    el(Power, { size: 16 }),
                  )
              "
            />
            <OneControl
              v-if="phase === 'connected'"
              :render="
                () =>
                  el(
                    IconButton,
                    {
                      size: 'small',
                      label: i18n('popup_action_open'),
                      loading: opening,
                      onClick: openApp,
                    },
                    el(ArrowUpRight, { size: 17 }),
                  )
              "
            />
          </PopupHeader>

          <div class="popup-workspace">
            <OneControl
              class="popup-tabs"
              :render="
                () =>
                  el(BlockedTab, {
                    label: 'Faster Connector',
                    value: view,
                    options: [
                      {
                        value: 'downloads',
                        id: 'downloads-tab',
                        panelId: 'downloads-pane',
                        label: el(
                          'span',
                          { className: 'tab-caption' },
                          el(ArrowDownToLine, { size: 15 }),
                          i18n('media_downloads'),
                        ),
                      },
                      {
                        value: 'media',
                        id: 'media-tab',
                        panelId: 'media-pane',
                        label: el(
                          'span',
                          { className: 'tab-caption' },
                          el(ScanLine, { size: 15 }),
                          i18n('sniffer_tab'),
                          resourceCount ? el('small', null, resourceCount) : null,
                        ),
                      },
                    ],
                    onChange: (next) => {
                      if (next === 'downloads' || next === 'media') view = next;
                    },
                  })
              "
            />

            <div class="popup-panes">
              <div
                id="downloads-pane"
                role="tabpanel"
                aria-labelledby="downloads-tab"
                v-show="view === 'downloads'"
              >
                <Transition name="phase-switch" mode="out-in">
                  <section
                    v-if="phase === 'initializing'"
                    key="initializing"
                    class="popup-page popup-skeleton"
                    aria-busy="true"
                  >
                    <OneControl
                      :render="
                        () => el(Spinner, { size: 20, label: i18n('popup_status_checking') })
                      "
                    />
                  </section>
                  <section
                    v-else-if="errorType === 'ApiCompatibilityError'"
                    key="unsupported"
                    class="popup-page popup-unsupported"
                  >
                    <UnsupportedDesktop
                      layout="page"
                      :version="version"
                      :checking="checking"
                      @retry="checkAgain"
                    />
                  </section>
                  <section
                    v-else-if="phase === 'launching'"
                    key="launching"
                    class="popup-page popup-launching"
                  >
                    <div class="popup-launching__content">
                      <OneControl
                        :render="
                          () => el(Spinner, { size: 20, label: i18n('popup_status_checking') })
                        "
                      />
                      <div class="popup-launching__copy" role="status" aria-live="polite">
                        <h2>{{ i18n('popup_launching_title', 'Starting Faster') }}</h2>
                        <p>
                          {{
                            i18n(
                              'popup_launching_hint',
                              'Waiting for the desktop app to become ready…',
                            )
                          }}
                        </p>
                      </div>
                    </div>
                  </section>

                  <section
                    v-else-if="phase === 'connected' && globalStat"
                    key="connected"
                    class="popup-page"
                  >
                    <StatDashboard :stat="globalStat" :disabled="!enabled" />
                    <Transition name="pop">
                      <LegacyDesktopNotice
                        v-if="legacyDesktop && legacyDesktop !== noticeDismissed"
                        layout="popup"
                        :name="legacyDesktop"
                        class="popup-legacy"
                        @dismiss="dismissNotice"
                      />
                    </Transition>
                    <TaskList
                      v-if="!legacyDesktop"
                      :tasks="tasks"
                      :remote="remoteDesktop"
                      :can-remove="!!removalPolicy"
                      :confirm-removal="removalPolicy?.confirm"
                      :active-removal="removalOpen ? removal?.task?.gid : undefined"
                      :removing="removing"
                      @pause="(gid) => controlTask(gid, 'pause')"
                      @resume="(gid) => controlTask(gid, 'resume')"
                      @reveal="(gid) => showTaskContent(gid, 'reveal')"
                      @open="(gid) => showTaskContent(gid, 'open')"
                      @remove="requestRemoval"
                    />
                  </section>

                  <section v-else :key="phase" class="popup-page popup-unavailable">
                    <div class="connection-empty">
                      <NIcon :size="16" class="popup-banner__icon">
                        <AlertCircleOutline />
                      </NIcon>
                      <div
                        v-if="
                          errorType === 'ApiEngineStartingError' ||
                          errorType === 'ApiEngineUnavailableError'
                        "
                      >
                        <p class="popup-banner__title">
                          {{
                            errorType === 'ApiEngineStartingError'
                              ? i18n('error_engine_starting', 'Faster engine is starting')
                              : i18n('error_engine_unavailable', 'Faster engine is unavailable')
                          }}
                        </p>
                        <p class="popup-banner__hint">
                          {{
                            i18n(
                              'error_engine_hint',
                              'Open Faster to check the engine, then reconnect.',
                            )
                          }}
                        </p>
                      </div>
                      <div v-else-if="phase === 'failed'">
                        <p class="popup-banner__title">
                          {{ i18n('popup_launch_failed_title', 'Could not start Faster') }}
                        </p>
                        <p class="popup-banner__hint">
                          {{
                            activationFailed && !openLink
                              ? i18n(
                                  'popup_launch_link_hint',
                                  'The browser can start Faster through a link instead.',
                                )
                              : i18n(
                                  'popup_launch_failed_hint',
                                  'Check that Faster is installed and its API settings are correct.',
                                )
                          }}
                        </p>
                      </div>
                      <div v-else-if="errorType === 'ApiAuthError'">
                        <p class="popup-banner__title">
                          {{ i18n('popup_error_auth', 'API secret mismatch') }}
                        </p>
                        <p class="popup-banner__hint">
                          {{
                            i18n(
                              'popup_error_auth_hint',
                              'Check that the API secret in Settings matches your Faster configuration.',
                            )
                          }}
                        </p>
                      </div>
                      <div v-else-if="errorType === 'ApiTimeoutError'">
                        <p class="popup-banner__title">
                          {{ i18n('popup_error_timeout', 'Connection timed out') }}
                        </p>
                        <p class="popup-banner__hint">
                          {{
                            i18nSub(
                              'popup_error_timeout_hint',
                              [String(connectionPort)],
                              `Check your network or firewall settings. API port: ${connectionPort}`,
                            )
                          }}
                        </p>
                      </div>
                      <div v-else>
                        <p class="popup-banner__title">
                          {{ i18n('popup_error_unreachable', 'Cannot connect to Faster') }}
                        </p>
                        <p class="popup-banner__hint">
                          {{
                            i18nSub(
                              'popup_error_unreachable_hint',
                              [String(connectionPort)],
                              `Make sure Faster is running. API port: ${connectionPort}`,
                            )
                          }}
                        </p>
                      </div>
                    </div>
                    <div class="popup-actions popup-actions--unavailable">
                      <OneControl
                        v-if="errorType?.startsWith('ApiEngine')"
                        :render="
                          () =>
                            el(
                              Button,
                              { size: 'small', loading: opening, onClick: openApp },
                              i18n('popup_action_open'),
                            )
                        "
                      />
                      <OneControl
                        v-if="phase === 'failed' && activationFailed && !openLink"
                        :render="
                          () =>
                            el(
                              Button,
                              { size: 'small', onClick: launchThroughLink },
                              i18n('popup_action_launch_link'),
                            )
                        "
                      />
                      <OneControl
                        v-if="errorType === 'ApiAuthError'"
                        :render="
                          () =>
                            el(
                              Button,
                              {
                                size: 'small',
                                variant: 'primary',
                                onClick: openConnectionSettings,
                              },
                              i18n('options_section_connection') +
                                ' · ' +
                                i18n('popup_action_settings'),
                            )
                        "
                      />
                      <OneControl
                        v-else
                        :render="
                          () =>
                            el(
                              Button,
                              {
                                size: 'small',
                                variant: 'primary',
                                onClick: () =>
                                  errorType?.startsWith('ApiEngine') ? checkAgain() : launchApp(),
                              },
                              el(Rocket, { size: 14 }),
                              i18n(
                                phase === 'failed' || errorType?.startsWith('ApiEngine')
                                  ? 'popup_action_retry'
                                  : 'popup_action_launch',
                              ),
                            )
                        "
                      />
                    </div>
                  </section>
                </Transition>
              </div>
              <div
                id="media-pane"
                role="tabpanel"
                aria-labelledby="media-tab"
                v-show="view === 'media'"
              >
                <MediaPanel v-if="mediaVisited" :active="view === 'media'" />
              </div>
            </div>
          </div>
        </template>
      </div>
    </div>
  </NConfigProvider>
</template>

<style scoped>
.popup-unsupported {
  display: flex;
}
.popup-legacy {
  margin: 0 12px;
}
.sniffer-tab {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  white-space: nowrap;
}

/* The browser caps the popup's height, at 600 pixels before zoom, and the
 * page scrolls past it: one scrollbar whatever the zoom. */
.popup-root {
  width: 100%;
  display: flex;
  background: var(--color-surface);
  color: var(--color-on-surface);
  font-family: var(--font-sans);
}

.popup-content {
  width: 100%;
  min-width: 0;
  height: 580px;
  display: flex;
  flex-direction: column;
}
.popup-content > header,
.popup-tabs {
  flex: none;
}
.popup-workspace {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
}
.popup-content > .popup-skeleton {
  flex: 1;
}
.popup-panes > [role='tabpanel'] {
  display: flex;
  flex-direction: column;
  flex: 1 0 auto;
  min-width: 0;
  max-width: 100%;
}
@media (prefers-reduced-motion: no-preference) {
  .popup-panes > [role='tabpanel'] {
    animation: pane-appear 110ms ease-out;
  }
  @keyframes pane-appear {
    from {
      opacity: 0.78;
    }
    to {
      opacity: 1;
    }
  }
}
.popup-panes :deep(.popup-placeholder) {
  display: grid;
  align-content: center;
  flex: 1 0 auto;
}
.popup-panes :deep(.resources:not(.expanded):has(.popup-placeholder)),
.popup-panes
  :deep(
    .resources:not(.expanded)
      :is(.resource-body, .resource-stage, .resource-catalog, .resource-list):has(
        .popup-placeholder
      )
  ) {
  display: flex;
  flex-direction: column;
  flex: 1 0 auto;
}

.popup-launching {
  padding: 28px 20px;
  text-align: center;
}

.popup-launching__content {
  display: flex;
  align-items: center;
  justify-content: center;
  flex-direction: column;
  gap: 12px;
}

.popup-launching__copy h2 {
  font-size: 14px;
  font-weight: 600;
}

.popup-launching__copy p {
  margin-top: 2px;
  color: var(--color-on-surface-variant);
  font-size: 11px;
}

.popup-page {
  flex: 1 0 auto;
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.popup-unavailable {
  padding: 12px var(--popup-inset);
}
.connection-empty {
  display: flex;
  align-items: flex-start;
  gap: 8px;
}
.popup-banner__title {
  font-size: 13px;
  font-weight: 600;
}
.popup-banner__hint {
  font-size: 12px;
  color: var(--muted);
  margin-top: 3px;
}
.popup-actions {
  display: flex;
  gap: 8px;
  align-items: center;
  justify-content: flex-end;
  padding: 6px var(--popup-inset);
}
.popup-actions--unavailable {
  padding: 8px 0 0;
}
</style>

<style scoped>
.popup-root {
  --popup-inset: 14px;
  background: var(--surface);
  color: var(--fg);
}
.popup-workspace {
  background: var(--surface);
}
.popup-workspace > .popup-tabs {
  margin: 0 var(--popup-inset);
  padding: 0;
  border: 0;
  background: transparent;
}
.popup-tabs :deep([role='tablist']) {
  display: flex;
  width: 100%;
}
.popup-tabs :deep([role='tab']) {
  flex: 1 1 0;
  justify-content: center;
}
.popup-tabs :deep(.tab-caption) {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
}
.popup-tabs :deep(.tab-caption small) {
  font-variant-numeric: tabular-nums;
}
.popup-panes {
  display: flex;
  flex-direction: column;
  flex: 1 1 auto;
  min-height: 0;
  min-width: 0;
  overflow-x: hidden;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
  padding-block: 4px;
}
.popup-panes :deep(.popup-placeholder > div) {
  min-height: 112px;
  padding: 12px 16px;
  gap: 7px;
}
.popup-panes :deep(.popup-placeholder h2) {
  font-size: 13px;
  font-weight: 550;
  line-height: 1.45;
  margin: 0;
}
.popup-panes :deep(.popup-placeholder p) {
  margin: 0;
  line-height: 1.45;
}
.popup-panes :deep(.popup-placeholder > div > span:first-child) {
  width: 32px;
  height: 32px;
  border-radius: 10px;
  margin: 0;
}
.popup-panes :deep(.popup-placeholder svg) {
  width: 17px;
  height: 17px;
}
.popup-panes :deep(.resources:not(.expanded):has(> .popup-placeholder)) {
  min-height: 0;
  padding: 0;
}
.header-toggle :deep([aria-pressed='true']) {
  background: var(--soft);
  color: var(--fg);
}
.bulk-controls {
  display: flex;
  gap: 2px;
  padding-inline-end: 5px;
  margin-inline-end: 2px;
  border-inline-end: 1px solid var(--line);
}
.popup-skeleton {
  min-height: 200px;
  display: grid;
  place-items: center;
}
.popup-page.popup-skeleton {
  min-height: 106px;
}
.popup-actions--unavailable {
  flex-wrap: wrap;
}
</style>

import { browser } from 'wxt/browser';
import type { DesktopTask, TasksResponse } from './api';

const DOWNLOAD_BADGE_ALARM = 'faster-download-badge';
export const HANDOFF_VIEW_KEY = 'faster-handoff-download-view';
const ACTIVE_REFRESH_MS = 3_000;
const COLORS = { active: '#6550A0', waiting: '#735A17', paused: '#676075', media: '#7B3ED1' };
type TransferState = { kind: 'active' | 'waiting' | 'paused'; text: string };

export function transferBadge(tasks: DesktopTask[]): TransferState | null {
  const active = tasks.filter((task) => task.status === 'active');
  if (active.length) {
    let total = 0;
    let complete = 0;
    for (const task of active) {
      const length = Number(task.totalLength);
      if (!Number.isFinite(length) || length <= 0) return { kind: 'active', text: '↓' };
      total += length;
      complete += Math.max(0, Math.min(length, Number(task.completedLength) || 0));
    }
    return { kind: 'active', text: `${Math.floor((complete / total) * 100)}%` };
  }
  if (tasks.some((task) => task.status === 'waiting')) return { kind: 'waiting', text: '…' };
  if (tasks.some((task) => task.status === 'paused')) return { kind: 'paused', text: 'Ⅱ' };
  return null;
}

export function createTransferAction(
  fetchTasks: () => Promise<TasksResponse>,
  statusLabel: (kind: TransferState['kind']) => string,
) {
  const mediaCounts = new Map<number, number>();
  let current: ReturnType<typeof transferBadge> = null;
  let polling: Promise<void> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let initialized = false;

  async function renderTab(tabId: number, mediaCount: number) {
    await browser.action.setBadgeText({
      tabId,
      text:
        current?.text ?? (mediaCount ? (mediaCount > 99 ? '99+' : String(mediaCount)) : undefined),
    });
    if (current || mediaCount) {
      await browser.action.setBadgeBackgroundColor({
        tabId,
        color: COLORS[current?.kind ?? 'media'],
      });
    }
  }

  async function refreshBadge() {
    clearTimeout(timer);
    const snapshot = await fetchTasks().catch(() => null);
    const next = transferBadge(snapshot?.tasks ?? []);
    const changed = current?.kind !== next?.kind || current?.text !== next?.text;
    current = next;
    if (!initialized || changed) {
      initialized = true;
      await Promise.allSettled([
        browser.action.setBadgeText({ text: next?.text ?? '' }),
        browser.action.setTitle({
          title: next
            ? `Faster Connector · ${statusLabel(next.kind)} ${next.text}`
            : 'Faster Connector',
        }),
        ...(next ? [browser.action.setBadgeBackgroundColor({ color: COLORS[next.kind] })] : []),
        ...[...mediaCounts].map(([tabId, count]) => renderTab(tabId, count)),
      ]);
    }
    if (next?.kind === 'active') timer = setTimeout(() => void refresh(), ACTIVE_REFRESH_MS);
  }

  function refresh() {
    polling ??= refreshBadge().finally(() => {
      polling = undefined;
    });
    return polling;
  }

  browser.tabs.onRemoved.addListener((tabId) => mediaCounts.delete(tabId));
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === DOWNLOAD_BADGE_ALARM) void refresh();
  });

  return {
    refresh,
    async start() {
      if (!(await browser.alarms.get(DOWNLOAD_BADGE_ALARM))) {
        await browser.alarms.create(DOWNLOAD_BADGE_ALARM, { periodInMinutes: 0.5 });
      }
      await refresh();
    },
    async media(tabId: number, count: number) {
      mediaCounts.set(tabId, count);
      await renderTab(tabId, count);
    },
  };
}

/** The toolbar popup is transient. The download view is also available in a browser window. */
export function createHandoffPopup() {
  let opening: Promise<void> | undefined;
  let lastOpened = 0;
  async function show() {
    const userSettings = await browser.action.getUserSettings?.().catch(() => undefined);
    await browser.storage.session
      .set({ [HANDOFF_VIEW_KEY]: Date.now() + 5_000 })
      .catch(() => undefined);
    try {
      await browser.action.openPopup();
      return;
    } catch (error) {
      if (userSettings?.isOnToolbar !== false) {
        await browser.storage.session.remove(HANDOFF_VIEW_KEY).catch(() => undefined);
        throw error;
      }
    }
    const url = browser.runtime.getURL('/popup.html');
    const tabs = await browser.tabs.query({});
    const existing = tabs.find((tab) => tab.url?.startsWith(url + '?handoff=1'));
    if (existing) {
      await browser.windows.update(existing.windowId, { focused: true });
      return;
    }
    const [source] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    const params = new URLSearchParams({ handoff: '1' });
    if (source?.id !== undefined && /^https?:/.test(source.url ?? ''))
      params.set('tab', String(source.id));
    await browser.windows.create({
      url: url + '?' + params,
      type: 'popup',
      width: 528,
      height: 640,
      focused: true,
    });
  }
  return () => {
    if (Date.now() - lastOpened < 1_500) return Promise.resolve();
    opening ??= show()
      .then(() => {
        lastOpened = Date.now();
      })
      .finally(() => {
        opening = undefined;
      });
    return opening;
  };
}

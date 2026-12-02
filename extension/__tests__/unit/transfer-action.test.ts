import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing';
import type { DesktopTask } from '@/lib/api';
import { createHandoffPopup, transferBadge } from '@/lib/transfer-action';

function task(status: string, totalLength = '0', completedLength = '0'): DesktopTask {
  return {
    gid: 'a',
    name: 'archive.zip',
    status,
    totalLength,
    completedLength,
    downloadSpeed: '0',
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  fakeBrowser.reset();
});

describe('transfer action', () => {
  it('weights active progress by bytes and excludes completed tasks', () => {
    expect(
      transferBadge([
        task('active', '20', '10'),
        task('active', '80', '5'),
        task('complete', '1000', '1000'),
      ]),
    ).toEqual({ kind: 'active', text: '15%' });
    expect(transferBadge([task('active')])).toEqual({ kind: 'active', text: '↓' });
    expect(transferBadge([task('paused')])).toEqual({ kind: 'paused', text: 'Ⅱ' });
    expect(transferBadge([task('paused'), task('waiting')])).toEqual({
      kind: 'waiting',
      text: '…',
    });
    expect(transferBadge([task('complete')])).toBeNull();
  });

  it('uses a browser panel if the unpinned action cannot open its toolbar popup', async () => {
    vi.spyOn(browser.action, 'getUserSettings').mockImplementation(async () => ({
      isOnToolbar: false,
    }));
    vi.spyOn(browser.action, 'openPopup').mockRejectedValue(new Error('No toolbar anchor'));
    vi.spyOn(browser.tabs, 'query').mockImplementation(async () => []);
    const create = vi.spyOn(browser.windows, 'create');
    const show = createHandoffPopup();
    await Promise.all([show(), show()]);
    expect(create).toHaveBeenCalledExactlyOnceWith({
      url: browser.runtime.getURL('/popup.html') + '?handoff=1',
      type: 'popup',
      width: 528,
      height: 640,
      focused: true,
    });
  });
});

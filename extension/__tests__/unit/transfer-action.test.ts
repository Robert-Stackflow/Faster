import { afterEach, describe, expect, it, vi } from 'vitest';
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing';
import type { DesktopTask } from '@/lib/api';
import { createHandoffPopup, transferIconState } from '@/lib/transfer-action';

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
  it('weights unfinished progress by bytes and excludes completed tasks', () => {
    expect(
      transferIconState([
        task('active', '20', '10'),
        task('paused', '80', '5'),
        task('waiting'),
        task('complete', '1000', '1000'),
      ]),
    ).toEqual({ kind: 'active', percent: 15 });
    expect(transferIconState([task('active')])).toEqual({ kind: 'active' });
    expect(transferIconState([task('paused')])).toEqual({ kind: 'paused' });
    expect(transferIconState([task('paused'), task('waiting')])).toEqual({
      kind: 'waiting',
    });
    expect(transferIconState([task('complete')])).toBeNull();
  });

  it('keeps the same percentage when the same bytes pause, queue, and resume', () => {
    for (const kind of ['active', 'paused', 'waiting', 'active']) {
      expect(transferIconState([task(kind, '80', '35'), task('paused', '20', '2')])).toEqual({
        kind,
        percent: 37,
      });
    }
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

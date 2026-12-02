import { browser } from 'wxt/browser';

export function openMediaWorkspace(tabId?: number) {
  const page = browser.runtime.getURL('/media.html');
  return browser.tabs.create({ url: tabId === undefined ? page : `${page}?tab=${tabId}` });
}

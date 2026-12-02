import { browser } from 'wxt/browser';

export async function popupSourceTab() {
  const id = Number(new URLSearchParams(window.location.search).get('tab'));
  if (Number.isSafeInteger(id) && id > 0) return browser.tabs.get(id).catch(() => undefined);
  return (await browser.tabs.query({ active: true, currentWindow: true }))[0];
}

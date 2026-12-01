import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { launchColdStartBrowser } from '../support/browser';
import { until } from '../support/wait';

async function fasterIsRunning(): Promise<boolean> {
  const ping = await fetch('http://127.0.0.1:29111/ping', {
    signal: AbortSignal.timeout(2_000),
  }).catch(() => undefined);
  if (!ping?.ok) return false;
  const body: unknown = await ping.json();
  return (
    typeof body === 'object' && body !== null && 'product' in body && body.product === 'faster'
  );
}

test('launches Faster from the unpaired Connector', async () => {
  test.skip(
    process.env.FASTER_E2E_COLD_START !== '1',
    'Requires a clean, stopped Faster installation',
  );
  test.setTimeout(145_000);
  expect(await fasterIsRunning()).toBe(false);

  const profile = await mkdtemp(join(tmpdir(), 'faster-cold-launch-'));
  let launched: Awaited<ReturnType<typeof launchColdStartBrowser>> | undefined;
  try {
    launched = await launchColdStartBrowser(profile);
    const [context] = launched.browser.contexts();
    if (!context) throw new Error('Chrome did not open the temporary extension profile');
    const worker =
      context.serviceWorkers()[0] ??
      (await context.waitForEvent('serviceworker', { timeout: 10_000 }));
    const id = new URL(worker.url()).host;
    const sender = await context.newPage();
    await sender.goto(`chrome-extension://${id}/popup.html?e2e`);
    const response: unknown = await sender.evaluate(() =>
      chrome.runtime.sendMessage({ type: 'OPEN_DESKTOP' }),
    );
    expect(response).toMatchObject({ ok: true });
    await until('Faster launched by Native Messaging', fasterIsRunning, { timeout: 90_000 });
  } finally {
    await launched?.close();
    await rm(profile, { recursive: true, force: true }).catch(() => undefined);
  }
  expect(await fasterIsRunning()).toBe(true);
});

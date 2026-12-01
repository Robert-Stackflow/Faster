import { once } from 'node:events';
import { createServer } from 'node:http';
import { expect, test } from '@playwright/test';
import { desktopDebugReachable, invokeDesktop } from '../support/desktop';
import { until } from '../support/wait';

test('reports an unavailable GitHub update endpoint', async () => {
  test.skip(process.env.FASTER_E2E_INSTALLED_CHECKS !== '1', 'Requires an installed test app');
  expect(await desktopDebugReachable()).toBe(true);
  const attempted: string[] = [];
  const proxy = createServer();
  proxy.on('connect', (request, socket) => {
    attempted.push(request.url ?? '');
    socket.end('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  try {
    const address = proxy.address();
    if (typeof address !== 'object' || !address) throw new Error('The test proxy did not bind');
    await expect(
      invokeDesktop('check_for_update', {
        channel: 'stable',
        proxy: `http://127.0.0.1:${address.port}`,
      }),
    ).rejects.toThrow(/Update metadata \(stable\) failed/);
    expect(attempted).toContain('github.com:443');
  } finally {
    await new Promise<void>((resolve) => proxy.close(() => resolve()));
  }
});

test('checks, verifies and installs the signed Faster release', async () => {
  const expected = process.env.FASTER_E2E_UPDATE_VERSION;
  test.skip(!expected, 'Requires a published update and an older installed test app');
  test.setTimeout(240_000);
  expect(await desktopDebugReachable()).toBe(true);
  const version = await invokeDesktop<string>('plugin:app|version', {});
  expect(version).toBeTruthy();
  expect(version).not.toBe(expected);
  const update = await invokeDesktop<{ version: string } | null>('check_for_update', {
    channel: 'stable',
    proxy: null,
  });
  expect(update?.version).toBe(expected);
  await invokeDesktop('download_update', { version: expected }, { requireConnection: true });
  try {
    await invokeDesktop('apply_update', {}, { requireConnection: true });
  } catch (error) {
    // The running app can close its WebView during the native installer handoff.
    if (
      !(error instanceof Error) ||
      !/target page.*closed|execution context was destroyed/i.test(error.message)
    ) {
      throw error;
    }
  }
  if (process.platform === 'win32' && process.env.FASTER_E2E_INSTALLED_EXE) {
    // The installed Windows workflow checks both the executable and the running version.
    return;
  }
  await until(
    `Faster ${expected} to start after installation`,
    async () => (await invokeDesktop<string>('plugin:app|version', {})) === expected,
    { timeout: 120_000 },
  );
});

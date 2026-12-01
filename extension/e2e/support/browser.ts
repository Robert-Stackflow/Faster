/** Chrome for Testing: full codecs and unpacked extensions, unlike branded Chrome 137+. */
import { spawn } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium, type Browser as PlaywrightBrowser, type BrowserContext } from '@playwright/test';
import {
  Browser,
  detectBrowserPlatform,
  getInstalledBrowsers,
  install,
  resolveBuildId,
} from '@puppeteer/browsers';
import { until } from './wait';

const CACHE = join(import.meta.dirname, '..', '..', 'node_modules', '.cache', 'rayburst-e2e');

export const extensionPath =
  process.env.RAYBURST_E2E_EXTENSION ??
  join(import.meta.dirname, '..', '..', '.output', 'chromium-mv3');

export function connectorWorker(context: BrowserContext) {
  return until(
    'the Faster Connector service worker',
    async () => {
      for (const worker of context.serviceWorkers()) {
        if (!worker.url().startsWith('chrome-extension://')) continue;
        const isConnector = await worker
          .evaluate(() => {
            const manifest = chrome.runtime.getManifest();
            return (
              manifest.action?.default_popup === 'popup.html' &&
              manifest.permissions?.includes('nativeMessaging')
            );
          })
          .catch(() => false);
        if (isConnector) return worker;
      }
    },
    { timeout: 10_000, every: 250 },
  );
}

export async function installChrome(): Promise<string> {
  const platform = detectBrowserPlatform();
  if (!platform) throw new Error('Chrome for Testing does not support this platform');
  const buildId = await resolveBuildId(Browser.CHROME, platform, 'stable');
  const installed = await install({ browser: Browser.CHROME, buildId, cacheDir: CACHE });
  return installed.executablePath;
}

export async function chromePath(): Promise<string> {
  if (process.env.RAYBURST_E2E_CHROME) return process.env.RAYBURST_E2E_CHROME;
  const [latest] = (await getInstalledBrowsers({ cacheDir: CACHE }))
    .filter((item) => item.browser === Browser.CHROME)
    .sort((a, b) => b.buildId.localeCompare(a.buildId, undefined, { numeric: true }));
  if (!latest) throw new Error('Chrome for Testing is missing: run `pnpm e2e:install`');
  return latest.executablePath;
}

/** Windows Native Messaging can start desktop processes that outlive Chrome. */
export async function launchColdStartBrowser(profile: string) {
  const child = spawn(
    await chromePath(),
    [
      `--user-data-dir=${profile}`,
      `--disable-extensions-except=${extensionPath}`,
      `--load-extension=${extensionPath}`,
      '--remote-debugging-port=0',
      '--headless=new',
      '--no-first-run',
      '--no-default-browser-check',
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  const exited = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  const failed = new Promise<never>((_, reject) => child.once('error', reject));
  let browser: PlaywrightBrowser | undefined;

  async function close() {
    if (browser?.isConnected()) {
      const inspector = browser;
      const graceful = inspector
        .newBrowserCDPSession()
        .then((session) => session.send('Browser.close'))
        .catch(() => undefined);
      await Promise.race([graceful, delay(2_000)]);
    }
    // Use the owned Chrome process, without terminating the desktop it started.
    if (child.pid && child.exitCode === null && child.signalCode === null) child.kill();
    await Promise.race([exited, delay(2_000)]);
    if (browser) await Promise.race([browser.close().catch(() => undefined), delay(2_000)]);
  }

  try {
    const port = await Promise.race([
      failed,
      until(
        'Chrome to open its debugging port',
        async () => {
          if (child.exitCode !== null) throw new Error(`Chrome exited with ${child.exitCode}`);
          const [port] = (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split('\n');
          return port;
        },
        { timeout: 15_000, every: 250 },
      ),
    ]);
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`, { timeout: 10_000 });
    return { browser, close };
  } catch (error) {
    await close();
    throw error;
  }
}

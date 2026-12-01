/**
 * Ordinary downloads: browser takeover, then control from the popup. Specs act
 * only on tasks they create; the desktop may be running the user's own.
 */
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { test, expect } from '../fixtures';
import {
  deleteTask,
  desktopDebugReachable,
  engineTasks,
  fileName,
  invokeDesktop,
  rpc,
  track,
  type EngineStatus,
} from '../support/desktop';
import { fixtureDigest } from '../support/server';
import { until } from '../support/wait';

const MiB = 1 << 20;

function digest(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    createReadStream(path)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('hex')))
      .on('error', reject);
  });
}

const status = (gid: string) => rpc<EngineStatus>('aria2.tellStatus', gid);
const byName = (name: string) => async () =>
  (await engineTasks()).find((task) => fileName(task) === name);

test('a clicked link moves to Faster in background mode and the popup pauses and resumes it', async ({
  extension,
  fixtures,
}) => {
  const name = `e2e-${Date.now()}.bin`;
  const size = 48 * MiB;
  fixtures.file(`/files/${name}`, { size, rate: 4 * MiB });
  const page = await extension.context.newPage();
  await page.goto(fixtures.page('/downloads', `<a id="link" href="/files/${name}">${name}</a>`));
  await page.click('#link');
  const task = await until('the desktop task', byName(name));
  try {
    const popup = await extension.popup(page);
    const row = popup.locator('.task-row', { hasText: name });
    await row.getByRole('button', { name: 'Pause' }).click();
    await until('paused', async () => (await status(task.gid)).status === 'paused');
    // The icon turns into resume before the next poll confirms it.
    await row.getByRole('button', { name: 'Resume' }).click();
    await until('resumed', async () =>
      ['active', 'waiting'].includes((await status(task.gid)).status),
    );
    const state = track(task.gid);
    const done = await until(
      'completion',
      async () => {
        const current = await state();
        if (current.status === 'error') throw new Error(current.errorMessage);
        return current.status === 'complete' && current;
      },
      { timeout: 90_000 },
    );
    expect(Number(done.totalLength)).toBe(size);
    expect(await digest(done.path)).toBe(fixtureDigest(size));
  } finally {
    await deleteTask(task.gid);
  }
});

test('captures a replacement from the original page and resumes the same Faster task', async ({
  extension,
  fixtures,
}) => {
  test.skip(!(await desktopDebugReachable()), 'Start Faster with pnpm e2e:app for native IPC');
  const name = `e2e-recapture-${Date.now()}.bin`;
  const size = 16 * MiB;
  const resource = fixtures.file(`/files/${name}`, { size, rate: 2 * MiB, etag: '"fixture"' });
  const original = fixtures.temporaryRedirect(`/temporary/original/${name}`, resource);
  const { url: replacement } = fixtures.temporaryRedirect(`/temporary/renewed/${name}`, resource);
  const sourcePage = fixtures.page('/downloads', `<a href="${replacement}" download>${name}</a>`);
  const gid = await rpc<string>('aria2.addUri', [original.url], {
    out: name,
    split: '1',
    referer: sourcePage,
  });
  let captureId: string | undefined;
  try {
    await until('the partial file', async () => Number((await status(gid)).completedLength) > 0);
    await rpc('aria2.forcePause', gid);
    const paused = await until('the paused task', async () => {
      const current = await status(gid);
      return current.status === 'paused' && current;
    });
    expect(Number(paused.completedLength)).toBeLessThan(size);
    original.expire();
    expect((await fetch(original.url)).status).toBe(403);

    captureId = await invokeDesktop<string>('begin_link_recapture', { gid });
    if (!captureId) throw new Error('Start the desktop with pnpm e2e:app to request a replacement');
    const page = await extension.context.newPage();
    await page.goto(sourcePage);
    const popup = await extension.popup(page);
    await popup.getByRole('button', { name: 'Action', exact: true }).click();
    await popup.getByRole('menuitem', { name: 'Page resources' }).click();
    await popup.getByRole('checkbox', { name }).click();
    const send = popup.getByRole('button', { name: 'Send replacement link' });
    await send.click();
    await expect(send).toBeHidden();
    expect(await invokeDesktop('take_link_recapture', { id: captureId })).toEqual({
      state: 'received',
      url: replacement,
    });

    expect(await invokeDesktop('aria2_replace_uri', { gid, uri: replacement, captureId })).toBe(
      true,
    );
    expect((await status(gid)).completedLength).toBe(paused.completedLength);
    const task = track(gid);
    await rpc('aria2.unpause', gid);
    const complete = await until('resumed transfer completion', async () => {
      const current = await task();
      if (current.status === 'error') throw new Error(current.errorMessage);
      return current.status === 'complete' && current;
    });
    expect(await digest(complete.path)).toBe(fixtureDigest(size));
  } finally {
    try {
      if (captureId) await invokeDesktop('cancel_link_recapture', { id: captureId });
    } finally {
      await deleteTask(gid);
    }
  }
});

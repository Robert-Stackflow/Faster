import { expect, test } from '../fixtures';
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

test.describe('installed native messaging host', () => {
  test.use({ connectDesktop: false });
  test.skip(
    process.env.FASTER_E2E_COLD_START !== '1',
    'Requires a clean, stopped Faster installation',
  );

  test('launches Faster from the unpaired Connector', async ({ extension }) => {
    expect(await fasterIsRunning()).toBe(false);
    await extension.send<void>({ type: 'OPEN_DESKTOP' });
    await until('Faster launched by Native Messaging', fasterIsRunning, { timeout: 90_000 });
  });
});

import { expect, test } from '@playwright/test';
import { desktopDebugReachable, invokeDesktop } from '../support/desktop';

test('submits a test notification from the installed Faster app', async () => {
  test.skip(process.env.FASTER_E2E_INSTALLED_CHECKS !== '1', 'Requires an installed test app');
  expect(await desktopDebugReachable()).toBe(true);
  const access = await invokeDesktop<string>('notification_access_state', {});
  expect(access).toMatch(/^(allowed|blocked-for-app|blocked-for-user|blocked-by-policy)$/);
  test.skip(access !== 'allowed', `Windows notification access is ${access}`);
  await invokeDesktop('send_app_system_notification', {
    title: 'Faster',
    body: 'Faster installed notification verification',
  });
});

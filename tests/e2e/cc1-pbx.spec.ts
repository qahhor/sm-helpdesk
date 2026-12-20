import { expect, test } from '@playwright/test';
import { assertLoadEnvironment, startLoad, reviewFixture } from './helpers/cc1-combined';
import { dbRows } from './helpers/db';
import { E2E_PBX_KEY, e2eExtension, e2ePbxAccount } from './helpers/pbx';
import { acceptAndEnroll, createStaffInvitation } from './helpers/staff';

test('CC1 П17, П29. От запроса АТС до видимого номера в карточке оператора', async ({ page, request }, info) => {
  test.skip(process.env.CC1_PROFILE !== '1' || info.project.name !== 'desktop');
  const combined = process.env.CC1_COMBINED === '1';
  if (combined) assertLoadEnvironment();
  test.setTimeout(combined ? 360000 : 180000);
  const stamp = Date.now();
  const email = 'cc1-pbx-' + stamp + '@smartup.example';
  const token = createStaffInvitation({ email, name: 'CC1 PBX', role: combined ? 'admin' : 'care' });
  await acceptAndEnroll(page, { token, email, password: 'cc1-training-' + stamp });
  const [staff] = await dbRows<{ id: string }>('select id from auth."user" where email=$1', [email]);
  await e2ePbxAccount();
  await e2eExtension(staff!.id, '277');
  const ready = page.waitForResponse((res) => res.url().endsWith('/api/agent/call-card') && res.ok());
  await page.goto('/ru/agent');
  await ready;
  const stop = combined ? await startLoad(info, email) : null;
  const samples: number[] = [];
  const ringing = page.locator('[data-call-card="ringing"] [data-call-number]');
  let result;
  try {
    for (let i = 10; i < 30; i++) {
      const uuid = 'cc1-card-' + stamp + '-' + i;
      const caller = '9989011123' + i;
      const post = async (event: string) => {
        const response = await request.post('/api/webhooks/telephony/' + E2E_PBX_KEY, {
          data: {
            event, uuid, direction: 'inbound', caller, callee: '277', date: Math.floor(Date.now() / 1000),
            ...(event === 'call-end' ? { call_duration: '1', dialog_duration: '1' } : {}),
          },
          headers: { 'x-forwarded-for': '127.0.0.1' },
        });
        expect(response.status()).toBe(200);
      };
      const start = performance.now();
      await post('call-user-start');
      await ringing.filter({ hasText: '+998 90 *** ** ' + i }).waitFor({ state: 'visible', timeout: 12000 });
      samples.push(Math.ceil(performance.now() - start));
      await post('call-end');
      await expect(ringing).toHaveCount(0);
      const [row] = await dbRows<{ staff_user_id: string; status: string }>(
        'select staff_user_id,status from hdh_calls where external_call_id=$1', [uuid],
      );
      expect(row).toMatchObject({ staff_user_id: staff!.id, status: 'ended' });
    }
  } finally { result = await stop?.(); }
  const p95 = samples.slice().sort((a, b) => a - b)[Math.ceil(samples.length * 0.95) - 1]!;
  console.info('CC1 browser', { samples, p95 });
  if (result) await reviewFixture(page, result);
  expect(p95).toBeLessThanOrEqual(2000);
});

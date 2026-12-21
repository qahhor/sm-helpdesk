import { execFileSync, fork } from 'node:child_process';
import { resolve } from 'node:path';
import { expect, type Page, type TestInfo } from '@playwright/test';
import { dbRows } from './db';

type Result = { iterations: number; timeline: number; save: number; importMs: number; contactId: string; orgId: string };

export function assertLoadEnvironment() {
  const env = process.env;
  const id = env.HUB_TEMP_PG_ID;
  if (env.COMPOSE_PROJECT_NAME !== 'hlpdsk_tmp_grp' || !id || !/^[0-9a-f]{64}$/.test(id) ||
    !/^\d+$/.test(env.PG_PORT ?? '')) throw Error('Temporary environment required');
  const name = 'hlpdsk_tmp_grp_pg_' + env.PG_PORT;
  const check = execFileSync('docker', ['inspect', '--format', '{{.Id}} {{index .Config.Labels "hlpdsk.group"}}', name], { encoding: 'utf8' });
  if (check.trim() !== id + ' hlpdsk_tmp_grp') throw Error('Unexpected database');
  const port = execFileSync('docker', ['port', id, '5432/tcp'], { encoding: 'utf8' }).trim();
  if (port !== '127.0.0.1:' + env.PG_PORT || !env.HUB_DB_NAME) throw Error('Unexpected port');
  for (const key of ['DATABASE_URL_APP', 'DATABASE_URL_AUTH', 'DATABASE_URL_SUPERUSER']) {
    const url = new URL(env[key]!);
    if (url.host !== port || (key !== 'DATABASE_URL_SUPERUSER' && url.pathname !== '/' + env.HUB_DB_NAME))
      throw Error('Unexpected database');
  }
}

export async function startLoad(info: TestInfo, email: string) {
  const env = process.env;
  const { build } = await import('rolldown');
  const file = info.outputPath('cc1-load.mjs');
  await build({
    input: resolve('tests/e2e/helpers/cc1-workload.ts'), platform: 'node', external: ['pg-native'],
    resolve: { alias: { '@': resolve('src'), 'server-only': false } }, logLevel: 'silent',
    output: { file, format: 'esm', codeSplitting: false }
  });
  const child = fork(file, [email], { execArgv: [], env: { ...env, HUB_TEST_PBX: '1', HUB_SHOWCASE: '1' } });
  const message = <T>() => new Promise<T>((resolve, reject) => {
    const ended = () => reject(Error('Workload terminated'));
    if (child.exitCode !== null || !child.connected) return ended();
    child.once('exit', ended);
    child.once('error', reject);
    child.once('message', (value: T) => { child.off('exit', ended); resolve(value); });
  });
  const first = await message<{ ready: boolean }>();
  if (!first.ready) throw Error('Load did not start');
  return async () => {
    const done = message<Result>();
    if (child.connected) child.send('stop');
    const result = await done;
    console.info('CC1 combined', result);
    return result;
  };
}

export async function reviewFixture(page: Page, result: Result) {
  const link = '/ru/agent/contacts?id=' + result.contactId;
  await page.goto(link);
  const lab = page.locator('[data-contact-lab]');
  await lab.getByRole('button', { name: 'Запланировать разбор' }).click();
  const deleteReview = lab.getByRole('button', { name: 'Удалить разбор', exact: true });
  await expect(deleteReview).toBeVisible();
  await expect(lab).toContainText('Учебный материал и решение проверяющего тоже удалятся.');
  await expect.poll(async () => (await dbRows<{ status: string }>('select status from hdt_contact_jobs where source_id=$1', [result.contactId]))[0]?.status,
    { timeout: 95000, intervals: [1000, 2000] }).toBe('done');
  await page.reload();
  await expect(lab.locator('fieldset')).toHaveCount(5);
  await lab.locator('select[name="value.understood"]').selectOption('1');
  await lab.locator('select[name="reason.understood"]').selectOption('context');
  await lab.locator('input[name="confirmed"]').check();
  await lab.getByRole('button', { name: 'Подтвердить решение' }).click();
  await expect(lab).toContainText('80%');
  await page.goto('/ru/agent/organizations/' + result.orgId + '?tab=channels');
  await expect(page.locator('[data-lab-summary]')).toContainText('80%');
  await page.goto('/ru/agent/contacts?view=report');
  await expect(page.locator('[data-lab-summary]')).toContainText('совпадение 80%');
  const viewport = page.viewportSize();
  await page.setViewportSize({ width: 360, height: 844 });
  for (const [locale, name] of [['en', 'Delete review'], ['uz', 'Tahlilni öçiriş'], ['ru', 'Удалить разбор']] as const) {
    await page.goto('/' + locale + '/agent/contacts?id=' + result.contactId);
    const button = lab.getByRole('button', { name, exact: true });
    await expect(button).toBeVisible();
    expect(await button.evaluate((el) => {
      const rect = el.getBoundingClientRect();
      return rect.left >= 0 && rect.right <= window.innerWidth && el.scrollWidth <= el.clientWidth;
    })).toBe(true);
  }
  await deleteReview.click();
  await expect(lab.getByRole('button', { name: 'Запланировать разбор' })).toBeVisible();
  await page.reload();
  await expect(lab.getByRole('button', { name: 'Запланировать разбор' })).toBeVisible();
  if (viewport) await page.setViewportSize(viewport);
  // Отдельный произвольный материал и локальное воспроизведение без загрузки на сервер.
  await lab.locator('[name=custom]').check();
  await lab.locator('[name=line]').nth(0).fill('Жалоба на оплату');
  await lab.locator('[name=line]').nth(1).fill('Проверю оплату и перезвоню завтра');
  await lab.locator('[name=synthetic]').check();
  await lab.getByRole('button', { name: 'Запланировать разбор' }).click();
  await expect(deleteReview).toBeVisible();
  await expect.poll(async () => (await dbRows<{status:string}>(
    'select status from hdt_contact_jobs where source_id=$1',[result.contactId]))[0]?.status,
    { timeout:95000, intervals:[1000,2000] }).toBe('done');
  await page.reload();
  await expect(lab).toContainText('local-dialogue-v1');
  const wave = Buffer.alloc(44 + 8000 * 2 * 7);
  wave.write('RIFF'); wave.writeUInt32LE(wave.length-8,4); wave.write('WAVEfmt ',8);
  wave.writeUInt32LE(16,16); wave.writeUInt16LE(1,20); wave.writeUInt16LE(1,22);
  wave.writeUInt32LE(8000,24); wave.writeUInt32LE(16000,28); wave.writeUInt16LE(2,32);
  wave.writeUInt16LE(16,34); wave.write('data',36); wave.writeUInt32LE(wave.length-44,40);
  await lab.getByLabel('Тестовая запись с устройства').setInputFiles({ name:'cc1.wav',mimeType:'audio/wav',buffer:wave });
  const second = lab.locator('#lab-r1 button');
  await expect(second).toBeEnabled();
  await second.click();
  await expect.poll(()=>lab.locator('audio').evaluate(el => el instanceof HTMLAudioElement ? el.currentTime : -1)).toBeGreaterThanOrEqual(3);
  await deleteReview.click();
  await expect(lab.getByRole('button', { name: 'Запланировать разбор' })).toBeVisible();
  expect(result.iterations).toBeGreaterThanOrEqual(49);
  expect(result.timeline).toBeLessThanOrEqual(1500);
  expect(result.save).toBeLessThanOrEqual(500);
  expect(result.importMs).toBeLessThan(300000);
}

import { createHash } from 'node:crypto';
import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { saveAiSettings, saveRestrictedTopics } from '@/modules/hda/api/settings';
import { RESTRICTED_TOPICS } from '@/modules/hda/topics';
import { lockSettingTx, readSetting, writeSettingTx } from '@/modules/hdc/api';
import { staffCtx, staffWithRole } from './helpers/auth';
import { pools } from './helpers/db';

// Запись настройки в журнал аудита (план HDC1, шаг 1; решение 0514): прежнее значение рядом с новым, повтор того же
// значения журнал не засоряет, большое значение не роняет сохранение, а пишется сокращённой записью.

const audit = async (code: string) =>
  (await pools.root.query(`select diff from hdc_audit_log where action = 'settings.changed' and object_id = $1 order by created_on, audit_id`, [code])).rows.map((r) => r.diff);

const sha = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 16);

test('первая запись без прежнего значения, следующая с прежним', async () => {
  const admin = await staffWithRole('admin');
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_from', 5));
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_from', { a: 1 }));
  expect(await audit('test.hdc1_from')).toEqual([
    { code: 'test.hdc1_from', to: 5 },
    { code: 'test.hdc1_from', from: 5, to: { a: 1 } },
  ]);
  expect(await readSetting('test.hdc1_from')).toEqual({ a: 1 });
});

test('то же значение не пишется и не попадает в журнал; null сравнивается как значение', async () => {
  const admin = await staffWithRole('admin');
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_same', { b: [1, 2], a: 'x' }));
  const before = (await pools.root.query(`select modified_on from hdc_settings where code = 'test.hdc1_same'`)).rows[0];
  // Порядок ключей другой: для jsonb это то же значение.
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_same', { a: 'x', b: [1, 2] }));
  expect(await audit('test.hdc1_same')).toHaveLength(1);
  expect((await pools.root.query(`select modified_on from hdc_settings where code = 'test.hdc1_same'`)).rows[0]).toEqual(before);

  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_null', null));
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_null', null));
  expect(await audit('test.hdc1_null')).toEqual([{ code: 'test.hdc1_null', to: null }]);
});

test('большое значение сохраняется, в журнале сокращённая запись с размером и отпечатком', async () => {
  const admin = await staffWithRole('admin');
  const small = ['a'];
  const big = Array.from({ length: 300 }, (_, i) => `слово номер ${i}`);
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_big', small));
  await withActor(admin.actor, (tx) => writeSettingTx(tx, 'test.hdc1_big', big));
  expect(await readSetting('test.hdc1_big')).toEqual(big);
  const rows = await audit('test.hdc1_big');
  expect(rows[1]).toEqual({
    code: 'test.hdc1_big',
    truncated: true,
    fromSize: JSON.stringify(small).length,
    toSize: JSON.stringify(big).length,
    fromSha256: sha(small),
    toSha256: sha(big),
  });
  expect(JSON.stringify(rows[1]).length).toBeLessThan(4000);
});

test('обязательные темы AI с длинными списками сохраняются (раньше ошибка журнала)', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const input: Record<string, string> = {};
  for (const topic of RESTRICTED_TOPICS)
    for (const lang of ['ru', 'uz', 'en']) input[`${topic}.${lang}`] = Array.from({ length: 40 }, (_, i) => `${topic} ${lang} фраза ${i}`).join('\n');
  await expect(saveRestrictedTopics(admin, input)).resolves.toBeUndefined();
  const [row] = (await pools.root.query(`select diff from hdc_audit_log where action = 'settings.changed' and object_id = 'ai.restricted_topics'`)).rows;
  expect(row?.diff).toMatchObject({ code: 'ai.restricted_topics', truncated: true });
});

test('lockSettingTx: две транзакции администратора не теряют правки списка', async () => {
  const admin = await staffWithRole('admin');
  const add = (item: string) =>
    withActor(admin.actor, async (tx) => {
      const current = ((await lockSettingTx(tx, 'test.hdc1_list')) as string[] | undefined) ?? [];
      await new Promise((resolve) => setTimeout(resolve, 50));
      await writeSettingTx(tx, 'test.hdc1_list', [...current, item]);
    });
  await Promise.all([add('a'), add('b')]);
  expect(((await readSetting('test.hdc1_list')) as string[]).sort()).toEqual(['a', 'b']);
});

// HDA2, У2 (решение 0568): ошибка значения называет поле формы, чтобы экран поставил на него отметку и назвал его.
test('ошибка значения настроек AI называет поле формы: слово темы, число основной вкладки', async () => {
  const admin = staffCtx(await staffWithRole('admin'));
  const input: Record<string, string> = Object.fromEntries(RESTRICTED_TOPICS.flatMap((topic) => ['ru', 'uz', 'en'].map((lang) => [`${topic}.${lang}`, ''])));
  const topic = RESTRICTED_TOPICS[1]!;
  input[`${topic}.uz`] = 'soliq\nx';
  await expect(saveRestrictedTopics(admin, input)).rejects.toMatchObject({ code: 'invalid_input', field: `${topic}.uz` });
  const general = { minScore: '0', monthlyBudgetUsd: '100', userDailyLimit: '20', orgDailyLimit: 'много', cutoffPercent: '50' };
  await expect(saveAiSettings(admin, general)).rejects.toMatchObject({ code: 'invalid_input', field: 'orgDailyLimit' });
});

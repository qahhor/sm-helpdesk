import { expect, test } from 'vitest';
import { popularQueriesSetting, savePopularQueries } from '@/modules/hdk/api/popular-queries';
import { publicPopularQueries } from '@/modules/hdk/api/public';
import { staffCtx } from './helpers/auth';
import { pools } from './helpers/db';
import { seedTwoOrgs } from './isolation/fixture';

// "Часто ищут" на главной открытой справки (сверка с холстом 14.12, решение 0389 п. 29): фразы по языкам задаёт
// администратор со свежим входом, смена пишет settings.changed той же транзакцией, посетитель видит фразы своего языка.
// Журнал поиска сюда не попадает.

test('фразы "Часто ищут": только администратор со свежим входом, по языкам, с записью в журнал', async () => {
  const f = await seedTwoOrgs();
  const admin = staffCtx(f.adminStaff);
  await expect(savePopularQueries(staffCtx(f.care), { ru: 'смена', uz: '', en: '' })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(popularQueriesSetting(staffCtx(f.l1))).rejects.toMatchObject({ code: 'forbidden' });
  await expect(savePopularQueries({ ...admin, freshAuthAt: new Date(Date.now() - 3600_000) }, { ru: 'смена', uz: '', en: '' })).rejects.toMatchObject({ code: 'stale_session' });
  // Больше пяти фраз, слишком длинная фраза и лишнее поле: отказ.
  for (const bad of [{ ru: 'a\nb\nc\nd\ne\nf', uz: '', en: '' }, { ru: 'x'.repeat(41), uz: '', en: '' }, { ru: '', uz: '', en: '', de: 'x' }]) {
    await expect(savePopularQueries(admin, bad), JSON.stringify(bad)).rejects.toMatchObject({ code: 'invalid_input' });
  }

  const saved = await savePopularQueries(admin, { ru: '  закрыть   смену \n\nнакладная\nнакладная\r\nмаршрут агента', uz: 'smenani yopiş', en: '' });
  expect(saved).toEqual({ ru: ['закрыть смену', 'накладная', 'маршрут агента'], uz: ['smenani yopiş'], en: [] });
  expect(await popularQueriesSetting(admin)).toEqual(saved);
  expect(await publicPopularQueries('ru')).toEqual(['закрыть смену', 'накладная', 'маршрут агента']);
  expect(await publicPopularQueries('en')).toEqual([]);
  await expect(publicPopularQueries('de' as never)).rejects.toMatchObject({ code: 'invalid_input' });
  const rows = (await pools.root.query(`select actor_id, diff from hdc_audit_log where action = 'settings.changed' and object_id = 'kb.popular_queries' order by created_on desc limit 1`)).rows;
  expect(rows).toEqual([expect.objectContaining({ actor_id: f.adminStaff.userId, diff: { code: 'kb.popular_queries', to: saved } })]);

  // Пустые поля убирают строку на главной.
  expect(await savePopularQueries(admin, { ru: '', uz: '', en: '' })).toEqual({ ru: [], uz: [], en: [] });
  expect(await publicPopularQueries('ru')).toEqual([]);
});

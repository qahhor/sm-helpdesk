import { expect, test } from 'vitest';
import { withActor } from '@/db/with-actor';
import { writeAudit } from '@/modules/hdc/audit';
import { listAudit, RECENT_CHANGES_GROUPS } from '@/modules/hdc/api';
import { staffCtx } from './helpers/auth';
import { countTx } from './helpers/tx';
import { seedTwoOrgs } from './isolation/fixture';

// "Последние изменения" на главной настроек (план HDC1, шаг 5; разбор hdc И1, М4; ответ владельца на вопрос 1 плана):
// только изменения конфигурации (группы "Настройки", "Автоматизация", "AI-сотрудники") и только нужное число строк.

test('в последние изменения не попадают входы и действия с обращениями, попадают настройки, правила и AI-сотрудники', async () => {
  const f = await seedTwoOrgs();
  await withActor(f.adminStaff.actor, async (tx) => {
    await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: 'hdc1-5-setting' });
    await writeAudit(tx, { action: 'rule.created', objectType: 'rule', objectId: 'hdc1-5-rule' });
    await writeAudit(tx, { action: 'agent.token_issued', objectType: 'agent_token', objectId: 'hdc1-5-agent' });
    for (let i = 0; i < 10; i++) {
      await writeAudit(tx, { action: 'user.signed_in', objectType: 'user', objectId: `hdc1-5-user-${i}` });
      await writeAudit(tx, { action: 'ticket.created', objectType: 'ticket', objectId: `hdc1-5-ticket-${i}` });
    }
  });
  expect(RECENT_CHANGES_GROUPS).toEqual(['automation', 'settings', 'agents']);
  const page = await listAudit(staffCtx(f.adminStaff), { groups: RECENT_CHANGES_GROUPS, limit: 6 });
  expect(page.items.map((row) => row.objectId).sort()).toEqual(['hdc1-5-agent', 'hdc1-5-rule', 'hdc1-5-setting']);
});

test('limit ограничивает число строк одним запросом; курсор "Дальше" есть, если строк больше', async () => {
  const f = await seedTwoOrgs();
  await withActor(f.adminStaff.actor, async (tx) => {
    for (let i = 0; i < 9; i++) await writeAudit(tx, { action: 'settings.changed', objectType: 'setting', objectId: `hdc1-5-limit-${i}` });
  });
  const { result, app } = await countTx(() => listAudit(staffCtx(f.adminStaff), { groups: ['settings'], limit: 6 }));
  expect(result.items).toHaveLength(6);
  expect(result.nextCursor).not.toBeNull();
  expect(app).toBe(1);
});

test('limit и groups проверяются схемой: больше страницы и неизвестная группа отклоняются', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  await expect(listAudit(ctx, { limit: 51 })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAudit(ctx, { limit: 0 })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAudit(ctx, { groups: ['nope'] })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAudit(ctx, { groups: [] })).rejects.toMatchObject({ code: 'invalid_input' });
});

test('вид объекта отбора только из перечня AUDIT_OBJECT_TYPES (план HDC1, шаг 7; К5)', async () => {
  const f = await seedTwoOrgs();
  const ctx = staffCtx(f.adminStaff);
  await expect(listAudit(ctx, { objectType: 'not_a_type' })).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(listAudit(ctx, { objectType: 'setting' })).resolves.toBeDefined();
});

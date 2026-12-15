import { beforeEach, describe, expect, test } from 'vitest';
import { answerNps, buildCsv, exportNps, getNpsMetrics, npsPrompt, orgNps, postponeNps, saveNpsReview, saveNpsSurvey } from '@/modules/hdt/api';
import { clientCtx, staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Опрос NPS (план SQ1, шаг SQ1-1; решение 0421): окно опроса, ответ и откладывание за себя, показатели и разбор
// критиков, права базы (миграция 0370).

const DAY = 86_400_000;
let f: Fixture;
beforeEach(async () => {
  f = await seedTwoOrgs();
  // Участники вступили в организацию 40 дней назад: опрос уже положен.
  await memberSince(`org_id in ('${f.orgA.orgId}', '${f.orgB.orgId}')`, 40);
  // Опрос по умолчанию выключен (решение 0421, п. 7): тесты окна включают его.
  await setSurvey(true);
});

const setSurvey = (on: boolean) =>
  pools.root.query(`insert into hdc_settings (code, value) values ('nps.survey_enabled', $1::jsonb) on conflict (code) do update set value = excluded.value`, [JSON.stringify(on)]);

describe('выключатель опроса', () => {
  test('выключенный опрос не показывается и не принимает ответов; переключает только администратор', async () => {
    await setSurvey(false);
    const ctx = await clientCtx(f.aUser);
    expect(await npsPrompt(ctx)).toBe(false);
    await expect(answerNps(ctx, { score: 9 })).rejects.toMatchObject({ code: 'forbidden' });
    await expect(postponeNps(ctx)).rejects.toMatchObject({ code: 'forbidden' });
    await expect(saveNpsSurvey(staffCtx(f.care), { enabled: true })).rejects.toMatchObject({ code: 'forbidden' });
    await saveNpsSurvey(staffCtx(f.adminStaff), { enabled: true });
    expect(await npsPrompt(ctx)).toBe(true);
    const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'settings.changed' and actor_id = $1 order by created_on desc limit 1`, [f.adminStaff.userId]);
    expect(audit.rows[0].diff).toEqual({ code: 'nps.survey_enabled', from: false, to: true });
    expect((await getNpsMetrics(staffCtx(f.adminStaff), { period: '7' })).surveyEnabled).toBe(true);
  });
});

/** Дата вступления в организацию: триггер штампа не даёт менять created_on, поэтому мимо триггеров (суперпользователь в тестах). */
const memberSince = (where: string, daysAgo: number) =>
  pools.root.query(`set session_replication_role = replica; update hdu_memberships set created_on = now() - interval '${daysAgo} days' where ${where}; set session_replication_role = origin;`);

const rows = (userId: string) =>
  pools.root.query(`select state, score, comment, channel, postpone_count, postponed_until is not null as has_until from hdt_nps_responses where user_id = $1 order by created_on`, [userId]).then((r) => r.rows);

describe('окно опроса', () => {
  test('новый участник не видит опрос первые 30 дней', async () => {
    await memberSince(`user_id = '${f.aUser.userId}'`, 5);
    expect(await npsPrompt(await clientCtx(f.aUser))).toBe(false);
    await expect(answerNps(await clientCtx(f.aUser), { score: 9 })).rejects.toMatchObject({ code: 'already_rated' });
  });

  test('ответ закрывает окно на 90 дней, второй ответ отклоняется', async () => {
    const ctx = await clientCtx(f.aUser);
    expect(await npsPrompt(ctx)).toBe(true);
    await answerNps(ctx, { score: 9, comment: '  Удобно работать с заказами  ' });
    expect(await rows(f.aUser.userId)).toEqual([{ state: 'answered', score: 9, comment: 'Удобно работать с заказами', channel: 'portal', postpone_count: 0, has_until: false }]);
    expect(await npsPrompt(ctx)).toBe(false);
    await expect(answerNps(ctx, { score: 2 })).rejects.toMatchObject({ code: 'already_rated' });
    expect(await npsPrompt(ctx, new Date(Date.now() + 91 * DAY))).toBe(true);
  });

  test('"позже" на 14 дней, ответ после откладывания в той же строке, второе откладывание пропускает окно', async () => {
    const ctx = await clientCtx(f.aUser);
    await postponeNps(ctx);
    expect(await npsPrompt(ctx)).toBe(false);
    expect(await npsPrompt(ctx, new Date(Date.now() + 15 * DAY))).toBe(true);
    await answerNps(ctx, { score: 4 }, new Date(Date.now() + 15 * DAY));
    expect(await rows(f.aUser.userId)).toEqual([{ state: 'answered', score: 4, comment: null, channel: 'portal', postpone_count: 1, has_until: false }]);

    const other = await clientCtx(f.bUser);
    await postponeNps(other);
    await postponeNps(other, new Date(Date.now() + 15 * DAY));
    expect(await rows(f.bUser.userId)).toEqual([{ state: 'skipped', score: null, comment: null, channel: null, postpone_count: 2, has_until: false }]);
    expect(await npsPrompt(other, new Date(Date.now() + 30 * DAY))).toBe(false);
    await expect(postponeNps(other, new Date(Date.now() + 30 * DAY))).rejects.toMatchObject({ code: 'invalid_input' });
  });

  test('неверная оценка и лишние поля отклоняются', async () => {
    const ctx = await clientCtx(f.aUser);
    for (const input of [{ score: 11 }, { score: -1 }, { score: 'x' }, { score: 5, orgId: f.orgB.orgId }]) await expect(answerNps(ctx, input)).rejects.toMatchObject({ code: 'invalid_input' });
    expect(await rows(f.aUser.userId)).toEqual([]);
  });

  test('сотрудник не отвечает на опрос', async () => {
    expect(() => npsPrompt(staffCtx(f.care) as never)).toThrow(expect.objectContaining({ code: 'forbidden' }));
  });
});

describe('права базы', () => {
  test('клиент не видит чужие ответы и не пишет за другого', async () => {
    await answerNps(await clientCtx(f.bUser), { score: 1, comment: 'Медленно' });
    const seen = await asActor(pools.app, { type: 'client', userId: f.aUser.userId, orgId: f.orgA.orgId, orgRole: 'client_user' }, (c) => c.query(`select * from hdt_nps_responses`));
    expect(seen.rows).toEqual([]);
    await expect(
      asActor(pools.app, { type: 'client', userId: f.aUser.userId, orgId: f.orgA.orgId, orgRole: 'client_user' }, (c) =>
        c.query(`insert into hdt_nps_responses (org_id, user_id, state, score, channel, answered_on) values ($1, $2, 'answered', 10, 'portal', now())`, [f.orgB.orgId, f.bUser.userId]),
      ),
    ).rejects.toThrow();
  });

  test('клиент не меняет данный ответ и не пишет заметку разбора', async () => {
    await answerNps(await clientCtx(f.aUser), { score: 3 });
    const actor = { type: 'client', userId: f.aUser.userId, orgId: f.orgA.orgId, orgRole: 'client_user' } as const;
    await expect(asActor(pools.app, actor, (c) => c.query(`update hdt_nps_responses set score = 10`))).rejects.toThrow(/один раз/);
    await expect(asActor(pools.app, actor, (c) => c.query(`update hdt_nps_responses set review_note = 'x', reviewed_by = $1`, [f.aUser.userId]))).rejects.toThrow(/Customer Care/);
  });

  test('первая линия не пишет заметку разбора, даже мимо кода', async () => {
    await answerNps(await clientCtx(f.aUser), { score: 3 });
    const result = await asActor(pools.app, f.l1.actor, (c) => c.query(`update hdt_nps_responses set review_note = 'x', reviewed_by = $1`, [f.l1.userId]));
    expect(result.rowCount).toBe(0);
    expect((await pools.root.query(`select review_note from hdt_nps_responses where user_id = $1`, [f.aUser.userId])).rows).toEqual([{ review_note: null }]);
  });
});

describe('показатели и разбор', () => {
  test('индекс, доля ответивших, категории и критики', async () => {
    await pools.root.query(`update hdu_organizations set category = 'A' where org_id = $1`, [f.orgA.orgId]);
    await answerNps(await clientCtx(f.aUser), { score: 10 });
    await answerNps(await clientCtx(f.aAdmin), { score: 8 });
    await answerNps(await clientCtx(f.bUser), { score: 2, comment: 'Долго отвечают' });
    await postponeNps(await clientCtx(f.bAdmin));
    const view = await getNpsMetrics(staffCtx(f.l1), { period: '7' });
    expect(view.summary).toMatchObject({ count: 3, promoters: 1, passives: 1, detractors: 1, index: 0 });
    expect(view.windows).toEqual({ asked: 4, answered: 3, postponed: 1, skipped: 0, answeredPercent: 75 });
    expect(view.categories.map((row) => [row.category, row.summary.index])).toEqual([
      ['A', 50],
      [null, -100],
    ]);
    expect(view.months).toHaveLength(1);
    expect(view.detractors.map((d) => [d.orgName, d.score, d.comment, d.review])).toEqual([[f.orgB.name, 2, 'Долго отвечают', null]]);
    expect(view.canReview).toBe(false);
    expect(await orgNps(staffCtx(f.care), f.orgA.orgId)).toMatchObject({ count: 2, index: 50 });
    expect(await orgNps(staffCtx(f.care), f.orgB.orgId)).toMatchObject({ count: 1, index: -100 });
  });

  test('разбор критика: Customer Care, запись в журнале без текста; к оценке 7+ и первой линии нельзя', async () => {
    await answerNps(await clientCtx(f.bUser), { score: 2 });
    await answerNps(await clientCtx(f.aUser), { score: 9 });
    const view = await getNpsMetrics(staffCtx(f.care), { period: '7' });
    expect(view.canReview).toBe(true);
    const detractor = view.detractors[0]!;
    await expect(saveNpsReview(staffCtx(f.l1), { responseId: detractor.responseId, note: 'Позвонили' })).rejects.toMatchObject({ code: 'forbidden' });
    await saveNpsReview(staffCtx(f.care), { responseId: detractor.responseId, note: '  Позвонили, настроили права  ' });
    const after = await getNpsMetrics(staffCtx(f.care), { period: '7' });
    expect(after.detractors[0]?.review).toMatchObject({ note: 'Позвонили, настроили права', by: f.care.name });
    const audit = await pools.root.query(`select actor_id, object_type, object_id, org_id, diff from hdc_audit_log where action = 'nps.reviewed'`);
    expect(audit.rows).toEqual([{ actor_id: f.care.userId, object_type: 'nps_response', object_id: detractor.responseId, org_id: f.orgB.orgId, diff: { score: 2, updated: false } }]);
    const promoter = (await pools.root.query(`select response_id from hdt_nps_responses where user_id = $1`, [f.aUser.userId])).rows[0].response_id;
    await expect(saveNpsReview(staffCtx(f.care), { responseId: promoter, note: 'x' })).rejects.toMatchObject({ code: 'invalid_input' });
  });

  test('выгрузка CSV: срез по организациям, запись в журнале', async () => {
    await answerNps(await clientCtx(f.bUser), { score: 6, comment: '=HYPERLINK("x")' });
    await expect(exportNps(staffCtx(f.l1), { period: '7' })).rejects.toMatchObject({ code: 'forbidden' });
    const out = await exportNps(staffCtx(f.care), { period: '7' });
    expect(out.rows.map((row) => [row[1], row[4], row[5]])).toEqual([[f.orgB.name, 6, 'detractor']]);
    const csv = buildCsv(out.columns, out.rows);
    expect(csv).toContain(f.orgB.name);
    expect(csv).toContain(`'=HYPERLINK`);
    const audit = await pools.root.query(`select diff from hdc_audit_log where action = 'metrics.exported' and actor_id = $1`, [f.care.userId]);
    expect(audit.rows.map((r) => r.diff.report)).toEqual(['nps']);
  });
});

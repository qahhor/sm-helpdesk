import { readFileSync } from 'node:fs';
import { beforeEach, expect, test } from 'vitest';
import type { Actor, SystemActor } from '@/db/with-actor';
import { canEditGlossary, checkGlossaryCsv, deleteGlossaryTerm, glossaryForEditor, importGlossary, listGlossary, saveGlossaryTerm } from '@/modules/hdk/api/glossary';
import { glossaryPairTx, glossaryTermsTx } from '@/modules/hdk/core/glossary';
import { withActor } from '@/db/with-actor';
import { staffCtx } from './helpers/auth';
import { asActor, pools } from './helpers/db';
import { audit, member } from './helpers/kb-flow';
import { type Fixture, seedTwoOrgs } from './isolation/fixture';

// Веха K5, поток Б, задачи 5 и 7 (KB-40; решения 8 и 9 плана K5; решение 0241): глоссарий статей. Читает сотрудник с
// уровнем 1 хотя бы в одном пространстве, пишет управляющий (уровень 5 хотя бы в одном) и система; клиенту,
// посетителю и AI-сотруднику ни одной строки. Каждая правка пишет журнал аудита той же транзакцией. Перенос
// glossary.csv (вопрос 6 плана, решение 0245) повторно ничего не меняет.

let f: Fixture;
const SYSTEM: SystemActor = { type: 'system', job: 'cli' };
const PUBLIC = { type: 'public' } as const;
const AGENT = { type: 'agent', tokenId: '00000000-0000-4000-8000-000000000001', userId: '00000000-0000-4000-8000-000000000002', tools: [], ticketId: null } as const;
const rows = (actor: Actor, query: string, params: unknown[] = []) => asActor(pools.app, actor, (c) => c.query(query, params)).then((r) => r.rows);
const ORDER = { terms: { ru: 'заказ', uz: 'buyurtma', en: 'order' }, forbidden: { ru: ['заявка'], en: ['request'] }, allowed: { ru: ['заявка на доработку'] }, note: 'Термин бренда: документ клиента в Smartup' };

beforeEach(async () => {
  f = await seedTwoOrgs();
});

test('manager saves and deletes a term with an audit row in the same transaction, level 4 cannot write', async () => {
  const manager = staffCtx(f.adminStaff);
  const { termId } = await saveGlossaryTerm(manager, ORDER);
  const [term] = await listGlossary(manager);
  expect(term).toEqual({ termId, terms: ORDER.terms, allowed: ORDER.allowed, forbidden: ORDER.forbidden, note: ORDER.note });
  expect(await audit('kb.glossary_term_saved')).toMatchObject([{ actor_id: f.adminStaff.userId, object_id: termId, diff: { created: true, terms: ORDER.terms } }]);

  // Правка: пустые языки и пустое пояснение не хранятся, журнал называет прежние термины.
  await saveGlossaryTerm(manager, { termId, terms: { ru: 'заказ', uz: 'buyurtma' }, forbidden: { ru: ['заявка', 'заявочка'], uz: [] }, note: '  ' });
  expect(await listGlossary(manager)).toEqual([{ termId, terms: { ru: 'заказ', uz: 'buyurtma' }, allowed: {}, forbidden: { ru: ['заявка', 'заявочка'] }, note: null }]);
  expect((await audit('kb.glossary_term_saved'))[1]).toMatchObject({ object_id: termId, diff: { created: false, from: { terms: ORDER.terms } } });

  // Уровень 4 (care) читает, но не пишет: ни точкой входа, ни запросом в обход.
  const care = staffCtx(f.care);
  expect(await listGlossary(care)).toHaveLength(1);
  await expect(saveGlossaryTerm(care, { terms: { ru: 'смена' } })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(saveGlossaryTerm(care, { termId, terms: { ru: 'заказ клиента' } })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(deleteGlossaryTerm(care, { termId })).rejects.toMatchObject({ code: 'forbidden' });
  await expect(rows(f.care.actor, `insert into hdk_glossary_terms (terms) values ('{"ru": "смена"}')`)).rejects.toMatchObject({ code: '42501' });
  expect(await rows(f.care.actor, `update hdk_glossary_terms set note = 'чужая правка' returning 1`)).toEqual([]);
  expect(await rows(f.care.actor, `delete from hdk_glossary_terms returning 1`)).toEqual([]);

  // Отказ записи не оставляет строки журнала.
  expect(await audit('kb.glossary_term_saved')).toHaveLength(2);
  await deleteGlossaryTerm(manager, { termId });
  expect(await listGlossary(manager)).toEqual([]);
  expect(await audit('kb.glossary_term_deleted')).toMatchObject([{ object_id: termId, diff: { terms: { ru: 'заказ', uz: 'buyurtma' } } }]);
  await expect(deleteGlossaryTerm(manager, { termId })).rejects.toMatchObject({ code: 'not_found' });

  // Личный уровень 5 в одном пространстве достаточен (глоссарий общий для всех пространств).
  const own = await member('product', 5, ['internal']);
  expect(await saveGlossaryTerm(staffCtx(own), { terms: { ru: 'визит' } })).toMatchObject({ termId: expect.any(String) });
});

test('duplicate ru term, a variant equal to the term and malformed input are refused by code and by the database', async () => {
  const manager = staffCtx(f.adminStaff);
  await saveGlossaryTerm(manager, ORDER);
  // Повтор русского термина без учёта регистра: конфликт; в базе одна строка.
  await expect(saveGlossaryTerm(manager, { terms: { ru: 'Заказ' } })).rejects.toMatchObject({ code: 'conflict' });
  await expect(rows(f.adminStaff.actor, `insert into hdk_glossary_terms (terms) values ('{"ru": "ЗАКАЗ"}')`)).rejects.toMatchObject({ code: '23505' });
  // Вариант равен термину своего языка (регистр и узбекский апостроф не важны), вариант и допустимый и запрещённый.
  for (const input of [
    { terms: { ru: 'смена' }, forbidden: { ru: ['Смена'] } },
    { terms: { ru: 'направление', uz: "yo'nalish" }, forbidden: { uz: ['yoʻnalish'] } },
    { terms: { ru: 'смена' }, allowed: { ru: ['рабочая смена'] }, forbidden: { ru: ['рабочая смена'] } },
    { terms: { ru: '' } },
    { terms: { uz: 'smena' } },
    { terms: { ru: 'смена', de: 'Schicht' } },
    { terms: { ru: 'с'.repeat(81) } },
    { terms: { ru: 'смена' }, forbidden: { ru: Array.from({ length: 11 }, (_, i) => `вариант ${i}`) } },
    { terms: { ru: 'смена' }, forbidden: { ru: ['дубль', 'Дубль'] } },
    { terms: { ru: 'смена' }, note: 'п'.repeat(501) },
  ])
    await expect(saveGlossaryTerm(manager, input), JSON.stringify(input)).rejects.toMatchObject({ code: 'invalid_input' });
  // Те же формы база не пропускает и в обход кода (ограничения таблицы по языкам LOCALES).
  for (const [terms, forbidden] of [
    ['{"ru": "смена"}', '{"ru": ["смена"]}'],
    ['{"ru": "смена"}', '{"de": ["Schicht"]}'],
    ['{"ru": "смена"}', '{"ru": []}'],
    ['{"ru": "смена"}', '{"ru": [" смена2"]}'],
    ['{"ru": "смена"}', '{"ru": ["а", "А"]}'],
    ['{"uz": "smena"}', '{}'],
    ['{"ru": "смена", "en": ""}', '{}'],
  ])
    await expect(rows(f.adminStaff.actor, `insert into hdk_glossary_terms (terms, forbidden) values ($1, $2)`, [terms, forbidden]), `${terms} ${forbidden}`).rejects.toMatchObject({ code: '23514' });
  expect((await listGlossary(manager)).map((term) => term.terms.ru)).toEqual(['заказ']);
  expect(await audit('kb.glossary_term_saved')).toHaveLength(1);
});

test('client, visitor and AI staff read nothing, staff without a level gets forbidden, search covers every language', async () => {
  const manager = staffCtx(f.adminStaff);
  await saveGlossaryTerm(manager, ORDER);
  await saveGlossaryTerm(manager, { terms: { ru: 'торговая точка', uz: 'savdo nuqtasi', en: 'outlet' }, forbidden: { ru: ['магазин'] } });
  for (const actor of [f.aUser.actor, f.aAdmin.actor, PUBLIC, AGENT] as Actor[]) {
    expect(await rows(actor, `select 1 from hdk_glossary_terms`), actor.type).toEqual([]);
    expect(await rows(actor, `update hdk_glossary_terms set note = 'x' returning 1`), actor.type).toEqual([]);
    await expect(rows(actor, `insert into hdk_glossary_terms (terms) values ('{"ru": "чужое"}')`), actor.type).rejects.toMatchObject({ code: '42501' });
  }
  // Сотрудник без уровня ни в одном пространстве: ни строки, ни списка.
  const outsider = await member('product', 0);
  expect(await rows(outsider.actor, `select 1 from hdk_glossary_terms`)).toEqual([]);
  await expect(listGlossary(staffCtx(outsider))).rejects.toMatchObject({ code: 'forbidden' });
  // Поиск по термину, варианту и пояснению любого языка, без учёта регистра.
  for (const [q, expected] of [
    ['OUTLET', ['торговая точка']],
    ['buyurt', ['заказ']],
    ['магаз', ['торговая точка']],
    ['бренда', ['заказ']],
    ['', ['заказ', 'торговая точка']],
    ['нет такого', []],
  ] as const)
    expect((await listGlossary(staffCtx(f.l1), { q })).map((term) => term.terms.ru), q).toEqual(expected);
});

test('editor and readers of the pair get only the languages they need, without notes for the pair', async () => {
  const manager = staffCtx(f.adminStaff);
  const order = (await saveGlossaryTerm(manager, ORDER)).termId;
  await saveGlossaryTerm(manager, { terms: { ru: 'смена' }, forbidden: { ru: ['сессия'] }, note: 'только русский' });
  await saveGlossaryTerm(manager, { terms: { ru: 'отправка', en: 'shipment' } });
  // Редактор языка: термины с запрещёнными вариантами этого языка.
  expect((await glossaryForEditor(staffCtx(f.l1), { locale: 'en' })).map((t) => t.termId)).toEqual([order]);
  expect((await glossaryForEditor(staffCtx(f.l1), { locale: 'ru' })).map((t) => t.terms.ru)).toEqual(['заказ', 'смена']);
  await expect(glossaryForEditor(staffCtx(f.l1), { locale: 'de' })).rejects.toMatchObject({ code: 'invalid_input' });
  // Чтение для перевода (потоки А и В): термины с переводом на оба языка пары, только эти языки, без пояснения.
  const pair = await withActor(SYSTEM, (tx) => glossaryPairTx(tx, 'ru', 'en'));
  expect(pair).toEqual([
    { termId: order, terms: { ru: 'заказ', en: 'order' }, allowed: { ru: ['заявка на доработку'] }, forbidden: { ru: ['заявка'], en: ['request'] }, note: null },
    { termId: expect.any(String), terms: { ru: 'отправка', en: 'shipment' }, allowed: {}, forbidden: {}, note: null },
  ]);
  // Один язык (проверка качества): термины этого языка.
  expect((await withActor(SYSTEM, (tx) => glossaryPairTx(tx, 'ru', 'ru'))).map((t) => t.terms)).toEqual([{ ru: 'заказ' }, { ru: 'отправка' }, { ru: 'смена' }]);
  expect(await withActor(SYSTEM, (tx) => glossaryTermsTx(tx))).toHaveLength(3);
  // Сотрудник без уровня читает пусто и в чтении пары.
  const outsider = await member('product', 0);
  expect(await withActor(outsider.actor, (tx) => glossaryPairTx(tx, 'ru', 'en'))).toEqual([]);
});

test('glossary.csv import creates the terms once, a repeat changes nothing and fills only what is missing', async () => {
  const csv = readFileSync('glossary.csv', 'utf8');
  const total = csv.trim().split('\n').length - 1;
  // Сухой прогон: числа те же, база не меняется.
  expect(await importGlossary(SYSTEM, csv, { dryRun: true })).toEqual({ created: total, updated: 0, skipped: 0, conflicts: [] });
  expect((await pools.root.query(`select count(*)::int as n from hdk_glossary_terms`)).rows[0].n).toBe(0);
  expect(await audit('kb.glossary_imported')).toEqual([]);

  expect(await importGlossary(SYSTEM, csv)).toEqual({ created: total, updated: 0, skipped: 0, conflicts: [] });
  const terms = await withActor(SYSTEM, (tx) => glossaryTermsTx(tx));
  expect(terms).toHaveLength(total);
  expect(terms.find((t) => t.terms.ru === 'на маршруте')).toMatchObject({ terms: { ru: 'на маршруте', uz: 'yõnalişda', en: 'on the route' }, note: 'термин бренда, заменяет "в поле"; черновик, сверить с доской 4.02' });
  expect(await audit('kb.glossary_imported')).toMatchObject([{ diff: { created: total, updated: 0, skipped: 0 } }]);

  // Повтор: ничего не меняется, одна запись журнала на запуск.
  const before = (await pools.root.query(`select term_id, terms, note, modified_on from hdk_glossary_terms order by term_id`)).rows;
  expect(await importGlossary(SYSTEM, csv)).toEqual({ created: 0, updated: 0, skipped: total, conflicts: [] });
  expect((await pools.root.query(`select term_id, terms, note, modified_on from hdk_glossary_terms order by term_id`)).rows).toEqual(before);
  expect(await audit('kb.glossary_imported')).toHaveLength(2);

  // Правку управляющего импорт не затирает: дописывает только пустой язык.
  const visit = terms.find((t) => t.terms.ru === 'визит')!;
  await saveGlossaryTerm(staffCtx(f.adminStaff), { termId: visit.termId, terms: { ru: 'визит', uz: 'tashrif buyurish' }, forbidden: { ru: ['посещение'] }, note: 'сверено' });
  expect(await importGlossary(SYSTEM, csv)).toEqual({ created: 0, updated: 1, skipped: total - 1, conflicts: [] });
  expect((await withActor(SYSTEM, (tx) => glossaryTermsTx(tx))).find((t) => t.termId === visit.termId)).toEqual({
    termId: visit.termId,
    terms: { ru: 'визит', uz: 'tashrif buyurish', en: 'visit' },
    allowed: {},
    forbidden: { ru: ['посещение'] },
    note: 'сверено',
  });

  // Неверный файл: отказ без записи; импорт только у системы.
  await expect(importGlossary(SYSTEM, 'term,lang\nзаказ,ru\n')).rejects.toMatchObject({ code: 'invalid_input' });
  await expect(importGlossary(f.adminStaff.actor as unknown as SystemActor, csv)).rejects.toMatchObject({ code: 'forbidden' });
  expect(await audit('kb.glossary_imported')).toHaveLength(3);
});

test('M11: строка файла, которая спорит с вариантами управляющего, считается конфликтом с номером строки, а не "без изменений"', async () => {
  // Управляющий завёл "заказ" без узбекского термина и запретил узбекский вариант "zakaz".
  await saveGlossaryTerm(staffCtx(f.adminStaff), { terms: { ru: 'заказ' }, forbidden: { uz: ['zakaz'] }, note: null });
  const csv = 'ru,uz,en,note\nвизит,tashrif,visit,\nзаказ,zakaz,order,\n';
  expect(await importGlossary(SYSTEM, csv)).toEqual({ created: 1, updated: 0, skipped: 0, conflicts: [3] });
  expect(await audit('kb.glossary_imported')).toMatchObject([{ diff: { created: 1, updated: 0, skipped: 0, conflicts: 1 } }]);
});

// Проверка файла до переноса (команда kb:glossary-import) и право на правку глоссария в меню (разбор модуля hdk, план
// MR2, пункт Д): число строк или номер первой неверной строки, без записи в базу.
test('checkGlossaryCsv: число строк годного файла, номер неверной строки; правит глоссарий только управляющий', async () => {
  const count = () => pools.root.query(`select count(*)::int as n from hdk_glossary_terms`).then((r) => r.rows[0].n as number);
  const before = await count();
  expect(checkGlossaryCsv('ru,uz,en,note\nвизит,tashrif,visit,\nзаказ,zakaz,order,Документ клиента\n')).toEqual({ ok: true, rows: 2 });
  expect(checkGlossaryCsv('ru,uz,en,note\nвизит,tashrif,visit,\n,zakaz,order,\n')).toEqual({ ok: false, line: 3 });
  expect(checkGlossaryCsv('термин,перевод\nвизит,tashrif\n').ok).toBe(false);
  expect(await count()).toBe(before);
  expect(await canEditGlossary(staffCtx(await member('care', 5, ['help'])))).toBe(true);
  expect(await canEditGlossary(staffCtx(await member('agent_l2', 4, ['help'])))).toBe(false);
});

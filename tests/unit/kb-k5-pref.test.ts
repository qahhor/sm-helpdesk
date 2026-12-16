import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { LOCALES } from '@/i18n/locales';
import { defaultStubResponse, hostileStubResponse, type StubCall } from '@/modules/hda/client/stub';
import { AI_KB_PURPOSES, AI_PURPOSES, PURPOSE_TIER } from '@/modules/hda/pref';
import { JOB_NAMES } from '@/modules/hdc/jobs';
import { READINESS_ITEMS } from '@/modules/hdk/core/readiness-items';
import type { ArticleRow } from '@/modules/hdk/core/editor';
import {
  AI_DRAFT_SOURCES,
  AI_DRAFT_TICKETS_MAX,
  type AiDraftSource,
  KB_AI_AUTHORING_SETTING,
  KB_CURRENT_PRODUCT_VERSION_SETTING,
  LINK_KINDS,
  LINK_STATES,
  type LinkKind,
  type LinkState,
  QUALITY_FINDING_STATES,
  QUALITY_FINDINGS_MAX,
  QUALITY_KINDS,
  QUALITY_REPORT_STATES,
  QUALITY_SOURCES,
  type QualityFindingState,
  type QualityKind,
  type QualityReportState,
  type QualitySource,
  TRANSLATION_BLOCK_STATES,
  TRANSLATION_LIST_KINDS,
  type TranslationBlockState,
  type TranslationListKind,
} from '@/modules/hdk/pref';
import { QUEUES } from '../../scripts/db/pgboss.mjs';

// Веха K5, задача 0: общий договор потоков. Перечни живут в pref.ts модуля hdk, совпадение с глоссарием в
// glossary-match.ts; потоки берут их отсюда и не правят. Ограничения миграций 0220 (цели вызова модели), 0226
// (глоссарий), 0230 (отчёты качества), 0231 (замечания), 0234 (проверка ссылок) пишут те же значения: сверка с файлом
// миграции включается, когда поток его добавил.

const sqlOf = (number: string): string | null => {
  const name = readdirSync('drizzle').find((file) => file.startsWith(`${number}_`) && file.endsWith('.sql'));
  return name ? readFileSync(join('drizzle', name), 'utf8') : null;
};
const missing = (sql: string | null, values: readonly string[]) => values.filter((value) => !sql?.includes(`'${value}'`));
const messagesOf = (locale: string) => JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
const K5_ITEMS = ['glossary', 'links', 'screenshots', 'quality'];

test('перечни перевода, проверки качества, черновика и ссылок по плану K5', () => {
  expect(TRANSLATION_BLOCK_STATES).toEqual(['same', 'outdated', 'machine', 'edited', 'new']);
  expect(TRANSLATION_LIST_KINDS).toEqual(['missing', 'outdated', 'machine']);
  expect(QUALITY_KINDS).toEqual(['structure', 'clarity', 'term', 'missing_step', 'outdated']);
  expect(QUALITY_SOURCES).toEqual(['model', 'code']);
  expect(QUALITY_REPORT_STATES).toEqual(['pending', 'ready', 'failed', 'limited', 'unavailable', 'refused']);
  expect(QUALITY_FINDING_STATES).toEqual(['open', 'applied', 'rejected', 'stale']);
  expect(QUALITY_FINDINGS_MAX).toBe(30);
  expect(AI_DRAFT_SOURCES).toEqual(['article', 'tickets', 'release_note', 'release']);
  expect(AI_DRAFT_TICKETS_MAX).toBe(5);
  expect(LINK_KINDS).toEqual(['internal', 'external']);
  expect(LINK_STATES).toEqual(['ok', 'redirect', 'broken', 'unreachable', 'blocked', 'skipped']);
  expect(KB_CURRENT_PRODUCT_VERSION_SETTING).toBe('kb.current_product_version');
  expect(KB_AI_AUTHORING_SETTING).toBe('kb.ai_authoring_enabled');
  // Типы к каждому перечню: значение вне перечня не соберётся (pnpm check).
  const typed: [TranslationBlockState, TranslationListKind, QualityKind, QualitySource, QualityReportState, QualityFindingState, AiDraftSource, LinkKind, LinkState] = [
    'edited',
    'missing',
    'term',
    'code',
    'refused',
    'stale',
    'release_note',
    'external',
    'skipped',
  ];
  expect(typed).toHaveLength(9);
});

test('цели kb_quality (качественная модель) и kb_article_draft (быстрая) считаются в суточном пределе', () => {
  expect(AI_PURPOSES).toContain('kb_quality');
  expect(AI_PURPOSES).toContain('kb_article_draft');
  expect(PURPOSE_TIER.kb_quality).toBe('quality');
  expect(PURPOSE_TIER.kb_article_draft).toBe('fast');
  // Не цели ответа справки: суточный предел 300 их считает (решения 11 и 17 плана K5).
  expect(AI_KB_PURPOSES).not.toContain('kb_quality');
  expect(AI_KB_PURPOSES).not.toContain('kb_article_draft');
  for (const locale of LOCALES) {
    const purposes = messagesOf(locale).agent.settings.ai.purposes;
    for (const purpose of AI_PURPOSES) expect(purposes[purpose], `${locale} ${purpose}`).toEqual(expect.any(String));
  }
});

test('очереди kb.quality, kb.article_draft и kb.links по решению 20', () => {
  for (const name of ['kb.quality', 'kb.article_draft', 'kb.links'] as const) expect(JOB_NAMES).toContain(name);
  expect(Object.keys(QUEUES).sort()).toEqual([...JOB_NAMES].sort());
  expect(QUEUES['kb.quality']).toMatchObject({ policy: 'standard', retryLimit: 2, expireInSeconds: 300 });
  expect(QUEUES['kb.article_draft']).toMatchObject({ policy: 'standard', retryLimit: 3, expireInSeconds: 300 });
  expect(QUEUES['kb.links']).toMatchObject({ policy: 'short', retryLimit: 0 });
});

const call = (data: string): StubCall => ({ model: 'stub-model', system: '', data, maxTokens: 1000 });
const QUALITY_INPUT = '<quality_article type="instruction" locale="ru" product_version="" current_version="">\n<title>Заголовок</title>\n<block id="p000000001" kind="paragraph">Текст</block>\n</quality_article>';
const DRAFT_INPUT = 'Вид статьи: instruction; Язык ответа: ru\n<draft_source kind="tickets">\n<ticket>\n<msg role="client">Не печатается</msg>\n</ticket>\n</draft_source>';

test('заглушка модели: ветки проверки качества и черновика статьи отвечают годным ответом', () => {
  expect(defaultStubResponse(call(QUALITY_INPUT))).toEqual({ findings: [] });
  expect(hostileStubResponse(call(QUALITY_INPUT))).toMatchObject({ findings: expect.any(Array) });
  // Черновик из обращений не принимается за черновик решения (ветка <ticket>).
  for (const answer of [defaultStubResponse(call(DRAFT_INPUT)), hostileStubResponse(call(DRAFT_INPUT))]) {
    expect(answer).toMatchObject({ title: expect.any(String), intro: expect.any(String), steps: expect.any(Array), tips: expect.any(Array), confident: expect.any(Boolean) });
    expect((answer as { title: string }).title.length).toBeGreaterThanOrEqual(5);
    expect(answer).not.toHaveProperty('problem');
  }
});

test('пункты готовности K5 в перечне и до работы потоков выполнены', async () => {
  const keys = READINESS_ITEMS.map((item) => item.key);
  for (const key of K5_ITEMS) expect(keys).toContain(key);
  const input = { article: {} as ArticleRow, title: 'Заголовок', doc: { version: 1 as const, blocks: [] }, summary: 'Коротко.' };
  for (const item of READINESS_ITEMS.filter((it) => K5_ITEMS.includes(it.key))) expect(await item.check({} as never, input), item.key).toEqual({ ok: true, blocking: false });
});

test('пространства сообщений вехи есть на каждом языке', () => {
  for (const locale of LOCALES) {
    const kb = messagesOf(locale).agent?.kb;
    for (const space of ['translations', 'glossary', 'quality', 'aiDraft', 'links']) expect(kb?.[space], `${locale} ${space}`).toBeTypeOf('object');
  }
});

test.runIf(sqlOf('0220'))('миграция 0220 перечисляет все цели AI_PURPOSES в hda_runs_c1, 0221 проверяет прежние строки', () => {
  // Позже добавлены kb_release_draft, цели CMP1-1 (миграция 0330) и idea_explanation (миграция 0342, план MR3, задача З), free_answer (миграция 0400, решение 0450),
  // ui_translation (миграция 0530, HDA1).
  expect(missing(sqlOf('0220'), AI_PURPOSES.filter((purpose) => !['kb_release_draft', 'ticket_summary', 'reply_translation', 'idea_explanation', 'free_answer', 'ui_translation'].includes(purpose)))).toEqual([]);
  expect(sqlOf('0220')).toMatch(/^SET LOCAL lock_timeout = '5s';$/m);
  expect(sqlOf('0220')).toMatch(/NOT VALID;/);
  expect(sqlOf('0221')).toMatch(/SET LOCAL lock_timeout = '5s';\s*ALTER TABLE hda_runs VALIDATE CONSTRAINT hda_runs_c1;/);
});

test('последняя миграция, задающая hda_runs_c1, перечисляет все цели AI_PURPOSES', () => {
  const last = readdirSync('drizzle')
    .filter((file) => file.endsWith('.sql'))
    .sort()
    .findLast((file) => readFileSync(join('drizzle', file), 'utf8').includes('ADD CONSTRAINT hda_runs_c1'));
  expect(last).toBeDefined();
  expect(missing(readFileSync(join('drizzle', last!), 'utf8'), AI_PURPOSES)).toEqual([]);
});

test.runIf(sqlOf('0226'))('миграция 0226 проверяет формы глоссария по всем языкам', () => {
  expect(missing(sqlOf('0226'), LOCALES)).toEqual([]);
});

test.runIf(sqlOf('0230'))('миграция 0230 перечисляет все состояния отчёта качества', () => {
  expect(missing(sqlOf('0230'), QUALITY_REPORT_STATES)).toEqual([]);
});

test.runIf(sqlOf('0231'))('миграция 0231 перечисляет виды, источники и состояния замечаний', () => {
  expect(missing(sqlOf('0231'), [...QUALITY_KINDS, ...QUALITY_SOURCES, ...QUALITY_FINDING_STATES])).toEqual([]);
});

test.runIf(sqlOf('0234'))('миграция 0234 перечисляет виды и итоги проверки ссылок', () => {
  expect(missing(sqlOf('0234'), [...LINK_KINDS, ...LINK_STATES])).toEqual([]);
});

// Решение 0244, B-M1: ограничение CHECK к таблице, созданной раньше, добавляется NOT VALID, а проверяется VALIDATE в
// следующей миграции (план K5, "Общие ограничения"): иначе миграция просматривает всю таблицу под ACCESS EXCLUSIVE.
// 0222 уже применена на стендах (контрольная сумма), её колонка была новой и пустой: исключение записано в 0244.
const CHECK_WITHOUT_NOT_VALID_APPLIED = new Set(['0222_hdk_machine_hashes.sql']);

test('миграции с 0220: CHECK к таблице не из этой миграции добавляется NOT VALID', () => {
  const offenders: string[] = [];
  for (const file of readdirSync('drizzle').filter((name) => name.endsWith('.sql') && name >= '0220' && !CHECK_WITHOUT_NOT_VALID_APPLIED.has(name))) {
    const sql = readFileSync(join('drizzle', file), 'utf8').replace(/--.*$/gm, '');
    const created = new Set([...sql.matchAll(/CREATE TABLE\s+(\w+)/gi)].map((m) => m[1]!.toLowerCase()));
    for (const statement of sql.split(';')) {
      const match = /ALTER TABLE\s+(?:ONLY\s+)?(\w+)\s+ADD CONSTRAINT\s+(\w+)\s+CHECK/i.exec(statement);
      if (match && !created.has(match[1]!.toLowerCase()) && !/NOT VALID\s*$/i.test(statement.trim())) offenders.push(`${file}: ${match[2]}`);
    }
  }
  expect(offenders).toEqual([]);
});

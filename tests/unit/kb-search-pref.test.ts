import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { LOCALES } from '@/i18n/locales';
import { AI_PURPOSES, PURPOSE_TIER } from '@/modules/hda/pref';
import { JOB_NAMES } from '@/modules/hdc/jobs';
import type { AnswerPick, KbArticleHit, KbPart, KbSearchHit, OfferedPart } from '@/modules/hdk/kb-search-types';
import { ANSWER_LEAD_IDS, ARTICLE_TYPES, GAP_SOURCES, GAP_STATUSES, isListedType, KB_ACTOR_KINDS, KB_SEARCH_ZONES, UNLISTED_TYPES } from '@/modules/hdk/pref';
import { QUEUES } from '../../scripts/db/pgboss.mjs';

// Веха K4, задача 0: общий договор потоков. Перечни живут в pref.ts, типы в kb-search-types.ts; потоки берут их отсюда
// и не правят. Ограничения миграций 0205 (журнал поиска), 0206 (пробелы), 0210 (ответы) и 0212 (цели вызова модели)
// пишут те же значения: сверка с файлом миграции включается, когда поток его добавил.

const sqlOf = (number: string): string | null => {
  const name = readdirSync('drizzle').find((file) => file.startsWith(`${number}_`) && file.endsWith('.sql'));
  return name ? readFileSync(join('drizzle', name), 'utf8') : null;
};
const names = (sql: string | null, values: readonly string[]) => values.filter((value) => !sql?.includes(`'${value}'`));

test('search zones, actor kinds, gap sources and gap statuses are the lists of TZ 18.8', () => {
  expect(KB_SEARCH_ZONES).toEqual(['site', 'portal', 'widget']);
  expect(KB_ACTOR_KINDS).toEqual(['public', 'client']);
  expect(GAP_SOURCES).toEqual(['search', 'ticket', 'ai_handoff']);
  expect(GAP_STATUSES).toEqual(['open', 'planned', 'closed']);
});

test('AI fragment is the only unlisted type', () => {
  expect(UNLISTED_TYPES).toEqual(['ai_fragment']);
  for (const type of ARTICLE_TYPES) expect(isListedType(type), type).toBe(type !== 'ai_fragment');
});

test('answer lead ids are unique snake_case identifiers', () => {
  expect(ANSWER_LEAD_IDS.length).toBeGreaterThan(0);
  expect(new Set(ANSWER_LEAD_IDS).size).toBe(ANSWER_LEAD_IDS.length);
  for (const id of ANSWER_LEAD_IDS) expect(id).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
});

test('kb answer purposes use the fast tier', () => {
  expect(AI_PURPOSES).toContain('kb_answer');
  expect(AI_PURPOSES).toContain('kb_answer_public');
  expect(PURPOSE_TIER.kb_answer).toBe('fast');
  expect(PURPOSE_TIER.kb_answer_public).toBe('fast');
  // Подпись цели на экране настроек моделей есть на каждом языке.
  for (const locale of LOCALES) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    for (const purpose of AI_PURPOSES) expect(messages.agent.settings.ai.purposes[purpose], `${locale} ${purpose}`).toEqual(expect.any(String));
  }
});

test('kb.gaps and kb.answer jobs have queues', () => {
  expect(JOB_NAMES).toContain('kb.gaps');
  expect(JOB_NAMES).toContain('kb.answer');
  expect(Object.keys(QUEUES).sort()).toEqual([...JOB_NAMES].sort());
});

test('message namespaces of the milestone exist in every language', () => {
  for (const locale of LOCALES) {
    const messages = JSON.parse(readFileSync(`messages/${locale}.json`, 'utf8'));
    for (const space of [messages.kb?.search, messages.kb?.answer, messages.agent?.kb?.gaps, messages.agent?.ticket?.regulation, messages.agent?.ticket?.articleFlag])
      expect(space, locale).toBeTypeOf('object');
  }
});

test('search hit carries the address parts and the answer types reference blocks by id', () => {
  // Проверка формы типов договора: поле убрали или переименовали, файл не соберётся (pnpm check) и тест упадёт.
  const part: KbPart = { part: 0, heading: null, blockIds: ['b1'], text: 'Коротко' };
  const hit: KbSearchHit = { articleId: 'a', number: 1001, slug: 'x', title: 'X', locale: 'ru', type: 'instruction', audience: 'public', part: 1, heading: 'Шаги', blockIds: ['b1'], confident: true };
  const article: KbArticleHit = { articleId: 'a', number: 1001, slug: 'x', title: 'X', summary: 'Коротко', locale: 'ru', type: 'instruction', audience: 'public' };
  const offered: OfferedPart = { articleId: 'a', versionId: 'v', number: 1001, locale: 'ru', title: 'X', part: 1, heading: 'Шаги', blocks: [{ id: 'b1', text: 'Шаг' }] };
  const pick: AnswerPick = { articleId: 'a', locale: 'ru', versionId: 'v', blockIds: ['b1'] };
  expect(Object.keys(hit).sort()).toEqual(['articleId', 'audience', 'blockIds', 'confident', 'heading', 'locale', 'number', 'part', 'slug', 'title', 'type']);
  expect([part.part, article.number, offered.blocks[0]?.id, pick.blockIds[0]]).toEqual([0, 1001, 'b1', 'b1']);
});

test.runIf(sqlOf('0205'))('migration 0205 names every search zone and actor kind', () => {
  expect(names(sqlOf('0205'), [...KB_SEARCH_ZONES, ...KB_ACTOR_KINDS])).toEqual([]);
});

test.runIf(sqlOf('0206'))('migration 0206 names every gap source and status', () => {
  expect(names(sqlOf('0206'), [...GAP_SOURCES, ...GAP_STATUSES])).toEqual([]);
});

test.runIf(sqlOf('0210'))('migration 0210 names every actor kind and answer lead id', () => {
  expect(names(sqlOf('0210'), [...KB_ACTOR_KINDS, ...ANSWER_LEAD_IDS])).toEqual([]);
});

test.runIf(sqlOf('0212'))('migration 0212 lists every AI purpose of K4 in hda_runs_c1', () => {
  // Цели K5 (kb_quality, kb_article_draft) добавила миграция 0220: её сверяет tests/unit/kb-k5-pref.test.ts. Цели
  // помощника агента CMP1-1 добавила миграция 0330: её сверяет tests/unit/hda-summary.test.ts. idea_explanation добавила
  // миграция 0342 (план MR3, задача З), ui_translation миграция 0530 (HDA1).
  const later = ['kb_quality', 'kb_article_draft', 'kb_release_draft', 'ticket_summary', 'reply_translation', 'idea_explanation', 'free_answer', 'ui_translation'];
  expect(names(sqlOf('0212'), AI_PURPOSES.filter((purpose) => !later.includes(purpose)))).toEqual([]);
});

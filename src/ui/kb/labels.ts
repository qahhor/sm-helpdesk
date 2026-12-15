import 'server-only';
import { getTranslations } from 'next-intl/server';
import { ANSWER_LEAD_IDS, type AnswerLeadId } from '@/modules/hdk/api/search-paths';
import type { SearchBoxLabels } from './SearchBox';
import { KB_QUERY_MIN } from './search-client';
import type { SearchResultsLabels } from './SearchResults';

// Тексты строки и страницы поиска справки из messages/*.json (пространства kb.search, kb.answer, kbReader.view и
// kbFeedback) для обеих зон (веха K4, поток Д). Сессию не читает: язык берётся из адреса страницы, поэтому годится и открытой справке.

export async function searchBoxLabels(): Promise<SearchBoxLabels> {
  const t = await getTranslations('kb.search.box');
  return { label: t('label'), placeholder: t('placeholder'), submit: t('submit'), suggestions: t('suggestions'), tooShort: t('tooShort', { min: KB_QUERY_MIN }), clear: t('clear') };
}

export async function searchResultsLabels(): Promise<SearchResultsLabels> {
  const t = await getTranslations('kb.search.page');
  const a = await getTranslations('kb.answer');
  const v = await getTranslations('kbReader.view');
  const f = await getTranslations('kbFeedback');
  const r = await getTranslations('kbReader.article');
  return {
    title: t('title'),
    query: t('query'),
    enterQuery: t('enterQuery'),
    loading: t('loading'),
    preparing: t('preparing'),
    failed: t('failed'),
    articles: t('articles'),
    sections: { label: t('sections'), all: t('allSections') },
    // Шаблоны с {date} и {n}: значения подставляет браузер (число и дата известны только там).
    updated: t.raw('updated') as string,
    version: { yours: t('version.yours'), newer: t.raw('version.newer') as string },
    empty: { title: t('empty.title'), text: t('empty.text') },
    ask: { title: t('ask.title'), button: t('ask.button'), note: t('ask.note') },
    thinking: { title: a('thinking.title'), hint: a('thinking.hint') },
    // chosen с {title}: заголовок подставляет браузер.
    clarify: { title: a('clarify.title'), hint: a('clarify.hint'), chosen: a.raw('clarify.chosen') as string, others: a('clarify.others') },
    unavailable: { limited: a('unavailable.limited'), bot_check: a('unavailable.bot_check'), failed: a('unavailable.failed'), retry: a('unavailable.retry') },
    status: {
      answerReady: t('status.answerReady'),
      noAnswer: t('status.noAnswer'),
      found: { one: t.raw('status.found.one') as string, few: t.raw('status.found.few') as string, many: t.raw('status.found.many') as string, other: t.raw('status.found.other') as string },
    },
    rating: { question: a('rating.question'), yes: a('rating.yes'), no: a('rating.no'), thanks: a('rating.thanks'), failed: f('failed'), limited: f('limited') },
    answer: {
      title: a('title'),
      assistant: a('assistant'),
      badge: a('badge'),
      more: a('more'),
      source: a('source'),
      summary: a('summary'),
      translation: { machine: r('machine'), outdated: r('outdated') },
      leads: Object.fromEntries(ANSWER_LEAD_IDS.map((id) => [id, a(`lead.${id}`)])) as Record<AnswerLeadId, string>,
      // Функция в браузер не передаётся: уходит шаблон подписи шага, номер подставляет страница.
      view: { warning: v('warning'), info: v('info'), step: v.raw('step') as string },
    },
  };
}

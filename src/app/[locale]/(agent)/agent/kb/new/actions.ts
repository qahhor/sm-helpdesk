'use server';

import { randomBytes } from 'node:crypto';
import { resultRedirect } from '@/app/[locale]/(agent)/agent/kb/_flow/result-redirect';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale } from '@/i18n/locales';
import { createAiDraft } from '@/modules/hdk/api/ai-draft';
import { createDraftArticle } from '@/modules/hdk/api/articles';
import { ARTICLE_TYPES, type ArticleType, SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { articleTemplate } from '@/modules/hdk/api/doc';
import { isHdkError } from '@/modules/hdk/api/errors';
import { visibleSections } from '@/modules/hdk/api/kb-list';
import { requireStaffActor } from '@/modules/hdu/api';
import { bindSolutionSignature } from '@/modules/hdk/api/signatures';
import { createRefusalQuery, refusalQuery } from './refusal';

// "Новая статья" из списка /agent/kb (веха K1, задача 9; SK1, шаг 1): пространство, раздел, вид, язык и шаблон.
// Права (уровень автора в пространстве), данные и раздел проверяют модуль hdk и база; после создания открывается
// редактор статьи. Аудитории public нет (решение 0188, пункт 5): статья пространства только для сотрудников и
// регламент внутренние, иначе для клиентов, если сотрудник не отметил "только через сотрудника".
//
// Веха K5, задача 11 (KB-11): источник текста "Опубликованная статья", "Заметка о релизе" или "Решённые обращения"
// создаёт статью с Claude. Отказы, права и источник проверяет модуль hdk; аудиторию черновика задают пространство и
// источник (внутренняя статья даёт только внутренний черновик). Отказ возвращает на форму с причиной и номерами.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const AI_SOURCES = new Set(['article', 'release_note', 'tickets', 'release']);
/** Номер из строки вида "SUP-120", "№ 42" или "42"; не номер: 0 (схема модуля отклонит). */
const numberOf = (raw: string) => Number(/^\D*(\d{1,12})$/.exec(raw.trim())?.[1] ?? 0);

/** Идентификатор блока запасной заготовки: 16 знаков base64url. */
const newBlockId = () => randomBytes(12).toString('base64url');

export async function createKbArticleAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor();
  const page = await getLocale();
  const field = (name: string) => String(form.get(name) ?? '').trim();
  const lang = field('locale');
  const locale = isLocale(lang) ? lang : isLocale(page) ? page : 'ru';
  const rawType = field('type');
  const type: ArticleType = (ARTICLE_TYPES as readonly string[]).includes(rawType) ? (rawType as ArticleType) : 'solution';
  const spaceCode = SPACE_CODE_PATTERN.test(field('spaceCode')) ? field('spaceCode') : '';
  const sectionId = UUID.test(field('sectionId')) ? field('sectionId') : '';
  const templateId = UUID.test(field('templateId')) ? field('templateId') : 'default';
  const moduleId = UUID.test(field('moduleId')) ? field('moduleId') : '';
  const signatureId = UUID.test(field('signatureId')) ? field('signatureId') : '';
  // План HDK2, У16: отказ возвращает форму с вводом автора, привязка к частой ошибке не теряется.
  const refused = (reason: string) =>
    `/${page}/agent/kb/new?${createRefusalQuery({ spaceCode, type, locale, sectionId, title: field('title'), moduleId, templateId: templateId === 'default' ? '' : templateId, internal: form.get('internal') === 'on', signatureId, reason })}`;
  if (!spaceCode) resultRedirect(refused('invalid_input'));
  const aiSource = field('aiSource');
  if (AI_SOURCES.has(aiSource)) {
    const labels = await getTranslations({ locale, namespace: 'agent.solutions.template' });
    const ai = await getTranslations('agent.kb.aiDraft');
    const source =
      aiSource === 'tickets'
        ? { kind: 'tickets', numbers: field('aiTickets').split(/[\s,;]+/).filter(Boolean).slice(0, 10).map(numberOf) }
        : aiSource === 'release' ? { kind: 'release', version: field('aiRelease') } : { kind: aiSource, number: numberOf(field('aiArticle')) };
    // Отказ возвращает форму с выбором автора (решение 0244, U-I10).
    const back = (reason: string, numbers?: readonly number[]) =>
      `/${page}/agent/kb/new?${refusalQuery({ spaceCode, type, locale, sectionId, aiSource, aiArticle: field('aiArticle'), aiRelease: field('aiRelease'), aiTickets: field('aiTickets'), reason, ...(numbers ? { numbers } : {}) })}`;
    let next: string;
    try {
      const result = await createAiDraft(
        staff,
        { source, spaceCode, ...(sectionId ? { sectionId } : {}), type, locale },
        { template: { what: labels('what'), why: labels('why'), do: labels('do') }, note: (number) => ai('note', { number }), releaseNote: (version) => ai('releaseSourceNote', { version }) },
      );
      next = result.status === 'created' ? `/${page}/agent/solutions/${result.number}` : back(result.reason, result.numbers);
    } catch (error) {
      if (!isHdkError(error)) throw error;
      next = back(error.code);
    }
    resultRedirect(next);
  }
  const space = (await visibleSections(staff)).find((row) => row.code === spaceCode);
  const internal = form.get('internal') === 'on' || type === 'regulation' || space?.maxAudience === 'internal';
  // Запасная заготовка вида из подписей на языке статьи: если строки шаблона по умолчанию нет.
  const labels = await getTranslations({ locale, namespace: 'agent.solutions.template' });
  let target: string;
  try {
    const { number } = await createDraftArticle(staff, {
      locale,
      title: field('title'),
      audience: internal ? 'internal' : 'clients',
      type,
      spaceCode,
      ...(moduleId ? { moduleId } : {}),
      ...(sectionId ? { sectionId } : {}),
      templateId,
      ...(templateId === 'default' ? { doc: articleTemplate(type, { what: labels('what'), why: labels('why'), do: labels('do') }, newBlockId) } : {}),
    });
    target = `/${page}/agent/solutions/${number}`;
    // "Создать решение" из списка частых ошибок без решения (FR-MET-05): новое решение сразу привязано к сигнатуре.
    if (signatureId) {
      try {
        const bound = await bindSolutionSignature(staff, { number, signatureId });
        target += bound.status === 'bound' ? '?signature=bound' : `?signature=taken&taken=${bound.number}`;
      } catch (error) {
        if (!isHdkError(error)) throw error;
        target += '?signature=invalid';
      }
    }
  } catch (error) {
    if (!isHdkError(error)) throw error;
    target = refused(error.code);
  }
  resultRedirect(target);
}

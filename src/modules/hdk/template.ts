import type { SolutionDoc } from './doc-schema';
import { ARTICLE_TYPE_RULES, type ArticleType } from './pref';

// Заготовка нового решения (UX-W-01; план M5, задача 3, docs/decisions/0048-solution-editor.md). Три блока формы
// это три заголовка второго уровня в одном документе: "Что видит пользователь", "Почему так происходит", "Что сделать".
// Под первыми двумя пустой абзац, под третьим первый шаг. Сотрудник пишет под заголовками, шаги добавляет и
// переставляет в редакторе. Подписи заголовков на языке решения передаёт страница из messages/*.json.

export type TemplateLabels = { what: string; why: string; do: string };

/** Идентификаторы блоков заготовки: случайные, чтобы две заготовки не делили идентификаторы. */
export function solutionTemplate(labels: TemplateLabels, newId: () => string): SolutionDoc {
  const heading = (text: string) => ({
    type: 'heading' as const,
    attrs: { id: newId(), level: 2 as const },
    content: [{ type: 'text' as const, text }],
  });
  const paragraph = () => ({
    type: 'paragraph' as const,
    attrs: { id: newId() },
  });
  return {
    version: 1,
    blocks: [heading(labels.what), paragraph(), heading(labels.why), paragraph(), heading(labels.do), { type: 'step', attrs: { id: newId() }, content: [paragraph()] }],
  };
}

/**
 * Заготовка статьи по виду (KB-34, веха K0, задача 3; ARTICLE_TYPE_RULES в pref.ts): у решения прежняя заготовка из
 * трёх блоков, у инструкции заголовок "Что сделать" и первый шаг, у остальных видов пустой абзац. Полные шаблоны видов
 * с обязательными полями добавит K1 (KB-31).
 */
export function articleTemplate(type: ArticleType, labels: TemplateLabels, newId: () => string): SolutionDoc {
  const template = ARTICLE_TYPE_RULES[type].template;
  if (template === 'solution') return solutionTemplate(labels, newId);
  if (template === 'steps')
    return {
      version: 1,
      blocks: [
        { type: 'heading', attrs: { id: newId(), level: 2 }, content: [{ type: 'text', text: labels.do }] },
        { type: 'step', attrs: { id: newId() }, content: [{ type: 'paragraph', attrs: { id: newId() } }] },
      ],
    };
  return { version: 1, blocks: [{ type: 'paragraph', attrs: { id: newId() } }] };
}

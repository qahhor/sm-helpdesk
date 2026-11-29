import { ID_NODE_TYPES } from './doc-rules';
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
 * Копия документа шаблона с новыми идентификаторами блоков (веха K1, задача 5; решение 0205): статья из шаблона не
 * делит идентификаторы ни с шаблоном, ни с другой статьёй из него (по идентификаторам считаются разница версий и
 * изменённые блоки перевода). Меняется только attrs.id узлов с устойчивым идентификатором.
 */
export function withNewIds(doc: SolutionDoc, newId: () => string): SolutionDoc {
  const ids = ID_NODE_TYPES as readonly string[];
  const copy = (node: unknown): unknown => {
    if (Array.isArray(node)) return node.map(copy);
    if (node === null || typeof node !== 'object') return node;
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(node)) out[key] = copy(value);
    const { type, attrs } = out as { type?: unknown; attrs?: Record<string, unknown> };
    if (typeof type === 'string' && ids.includes(type) && attrs && typeof attrs.id === 'string') out.attrs = { ...attrs, id: newId() };
    return out;
  };
  return { version: 1, blocks: copy(doc.blocks) as SolutionDoc['blocks'] };
}

/**
 * Заготовка статьи по виду (KB-34, веха K0, задача 3; ARTICLE_TYPE_RULES в pref.ts). Веха K1, задача 5: документ
 * шаблона из hdk_templates (fromTemplate), если он есть, с новыми идентификаторами; без него прежняя заготовка: у решения
 * три блока, у инструкции заголовок "Что сделать" и первый шаг, у остальных видов пустой абзац.
 */
export function articleTemplate(type: ArticleType, labels: TemplateLabels, newId: () => string, fromTemplate?: SolutionDoc | null): SolutionDoc {
  if (fromTemplate) return withNewIds(fromTemplate, newId);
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

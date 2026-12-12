import { stripInvisible } from '@/modules/hdc/pref';
import type { Block, SolutionDoc } from './doc-schema';

// Черновик решения из ответа модели (ТЗ 11.10, FR-SOL-03; план M5, задача 7, решение 15). Чистая функция без базы.
// Модель возвращает только поля схемы 11.10 (заголовок, проблема, шаги, уверенность); документ собирает код. Ответ
// ложится в заготовку из трёх блоков формы (docs/decisions/0048, пункт 1): проблема под "Что видит пользователь",
// "Почему так происходит" остаётся пустым для сотрудника, шаги под "Что сделать". Текст модели становится только
// текстовыми узлами: ни ссылок, ни разметки, ни изображений модель в документ добавить не может.

export type DraftContent = { problem: string; steps: readonly string[] };

const CONTROL = /[\u0000-\u0008\u000B-\u001F\u007F]/g;

const paragraph = (newId: () => string, text: string): Block => {
  // Невидимые знаки ответа модели (знаки-теги, соединители) в документ не попадают (0057, M1s).
  const clean = stripInvisible(text).replace(CONTROL, '').replace(/\s+/g, ' ').trim();
  return { type: 'paragraph', attrs: { id: newId() }, ...(clean ? { content: [{ type: 'text', text: clean.slice(0, 10_000) }] } : {}) } as Block;
};

export function draftIntoTemplate(template: SolutionDoc, draft: DraftContent, newId: () => string): SolutionDoc {
  const problem = draft.problem.split(/\n\s*\n|\n/).map((part) => part.trim()).filter(Boolean);
  const problemBlocks = (problem.length > 0 ? problem : ['']).map((text) => paragraph(newId, text));
  const stepTexts = draft.steps.map((s) => s.trim()).filter(Boolean);
  const stepBlocks = (stepTexts.length > 0 ? stepTexts : ['']).map((text) => ({ type: 'step', attrs: { id: newId() }, content: [paragraph(newId, text)] }) as Block);
  const headings = template.blocks.map((block, index) => (block.type === 'heading' ? index : -1)).filter((index) => index >= 0);
  if (headings.length < 3) return { version: 1, blocks: [...problemBlocks, ...stepBlocks] };
  const [what, why, todo] = headings as [number, number, number];
  return {
    version: 1,
    blocks: [template.blocks[what]!, ...problemBlocks, ...template.blocks.slice(why, todo + 1), ...stepBlocks],
  };
}

// --- Черновик статьи с Claude (веха K5, задача 11; KB-11, K-T5; решение 17 плана K5) ---
//
// Ответ модели: заголовок, вступление, шаги, советы. Документ собирает код по заготовке вида статьи (шаблон по
// умолчанию или запасная заготовка articleTemplate): вступление абзацами, шаги блоками "шаг", советы блоками
// "предупреждение" с тоном info. Текст модели становится только текстовыми узлами, как у черновика решения: ни ссылок,
// ни отметок, ни изображений, ни HTML модель в документ добавить не может. "Коротко" модель не пишет (решение 0209).

export type ArticleDraftContent = { intro: string; steps: readonly string[]; tips: readonly string[] };

const isEmptyParagraph = (block: Block) => block.type === 'paragraph' && !(block.content ?? []).some((node) => node.type === 'text' && node.text.trim() !== '');
const isEmptyStep = (block: Block) => block.type === 'step' && block.content.every((child) => child.type === 'paragraph' && isEmptyParagraph(child as Block));

/**
 * Документ черновика из ответа модели и заготовки вида. Заготовка с тремя заголовками (решение): вступление под первым,
 * второй блок автору, шаги под третьим. Иначе вступление на месте первого пустого абзаца заготовки (или в начале),
 * шаги на месте первого пустого шага (или после всего), советы в конце. Пустые абзацы и шаги заготовки уходят; если
 * шагов модель не дала, пустой шаг заготовки остаётся автору.
 */
export function articleDraftIntoTemplate(template: SolutionDoc, draft: ArticleDraftContent, newId: () => string): SolutionDoc {
  const intro = draft.intro
    .split(/\n\s*\n|\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((text) => paragraph(newId, text));
  const steps = draft.steps
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ type: 'step', attrs: { id: newId() }, content: [paragraph(newId, text)] }) as Block);
  const tips = draft.tips
    .map((text) => text.trim())
    .filter(Boolean)
    .map((text) => ({ type: 'callout', attrs: { id: newId(), tone: 'info' }, content: [paragraph(newId, text)] }) as Block);
  const headings = template.blocks.map((block, index) => (block.type === 'heading' ? index : -1)).filter((index) => index >= 0);
  if (headings.length >= 3) {
    const [what, why, todo] = headings as [number, number, number];
    const between = template.blocks.slice(why, todo + 1);
    const after = template.blocks.slice(todo + 1).filter((block) => !isEmptyParagraph(block) && !isEmptyStep(block));
    const keepStep = steps.length === 0 ? template.blocks.slice(todo + 1).filter(isEmptyStep).slice(0, 1) : [];
    return { version: 1, blocks: [template.blocks[what]!, ...(intro.length > 0 ? intro : [paragraph(newId, '')]), ...between, ...steps, ...keepStep, ...after, ...tips] };
  }
  const out: Block[] = [];
  let introPlaced = false;
  let stepsPlaced = false;
  for (const block of template.blocks) {
    if (isEmptyParagraph(block)) {
      if (!introPlaced) out.push(...intro);
      introPlaced = true;
      continue;
    }
    if (isEmptyStep(block)) {
      if (!stepsPlaced) out.push(...(steps.length > 0 ? steps : [block]));
      stepsPlaced = true;
      continue;
    }
    out.push(block);
  }
  if (!introPlaced) out.unshift(...intro);
  if (!stepsPlaced) out.push(...steps);
  out.push(...tips);
  return { version: 1, blocks: out.length > 0 ? out : [paragraph(newId, '')] };
}

export type DraftSourceBlock = { kind: string; text: string };

/**
 * Текст опубликованной статьи для черновика с Claude (14.3 ТЗ, решение владельца 0245): блоки по порядку с видом и
 * текстом без разметки. Адреса ссылок, изображения и их описания для незрячих, код видео, повторно используемые блоки и
 * ссылки на статьи в модель не уходят; подпись изображения, название видео (видимый текст статьи, решение владельца
 * 0245, п. 3) и код уходят своим текстом. Пустые блоки пропускаются.
 */
export function draftSourceBlocks(doc: SolutionDoc): DraftSourceBlock[] {
  const out: DraftSourceBlock[] = [];
  type AnyNode = { type: string; text?: string; attrs?: Record<string, unknown>; content?: AnyNode[] };
  const plain = (node: AnyNode): string => (node.type === 'text' ? (node.text ?? '') : node.type === 'hardBreak' ? '\n' : (node.content ?? []).map(plain).join(''));
  const push = (kind: string, text: string) => {
    const clean = text.trim();
    if (clean) out.push({ kind, text: clean });
  };
  const walk = (node: AnyNode, kind: string | null) => {
    switch (node.type) {
      case 'heading':
      case 'paragraph':
        push(kind ?? node.type, plain(node));
        return;
      case 'codeBlock':
        push('code', plain(node));
        return;
      case 'image':
        if (typeof node.attrs?.caption === 'string') push('caption', node.attrs.caption);
        return;
      case 'detailsSummary':
        push('details', plain(node));
        return;
      // EXT1-4b (решение 0345): название вкладки видимый текст статьи.
      case 'tabTitle':
        push('tab', plain(node));
        return;
      case 'video':
        if (typeof node.attrs?.title === 'string') push('video', node.attrs.title);
        return;
      case 'reusableBlock':
      case 'articleLink':
        return;
    }
    const inner = node.type === 'step' ? 'step' : node.type === 'callout' ? (node.attrs?.tone === 'warning' ? 'warning' : 'tip') : node.type === 'bulletList' || node.type === 'orderedList' ? 'list' : node.type === 'tableCell' || node.type === 'tableHeader' ? 'cell' : kind;
    for (const child of node.content ?? []) walk(child, inner);
  };
  for (const block of doc.blocks) walk(block as unknown as AnyNode, null);
  return out;
}

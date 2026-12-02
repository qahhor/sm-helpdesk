import type { Locale } from '@/i18n/locales';
import type { ArticleType } from '@/modules/hdk/pref';
import { scanText } from '@/modules/hdc/pref';
import type { QualityBlock } from '@/modules/hdk/quality-plan';
import type { Redaction } from './assemble';
import { escapeData, orgRedactions, REDACTED, redactTerms, sanitizeForAi } from './util';

// Модуль hda: вход модели проверки качества статьи (веха K5, поток В, задача 8; цель kb_quality; ТЗ 14.3 с решением
// владельца 0245: "текст версии статьи любого вида без адресов ссылок и изображений, её вид, язык и версия Smartup").
// Блоки выбирает модуль hdk (buildQualityBlocks): заголовок, "Коротко" и до 60 блоков текста без разметки, до 20 000
// знаков. Здесь только запись: вид, язык, версия статьи и текущая версия Smartup атрибутами; каждый текст после
// очистки (невидимые знаки, почта, телефоны, длинные числа), адреса внутри текста заменены меткой, всё экранировано.
// Неопубликованная статья с обращениями-источниками (решение 0244, C1): заголовок решения из обращения это тема
// обращения, в ней и в тексте бывают название, ИНН организации и имена людей. Их вырезают по redaction, как у
// черновика решения (assembleDraftData), до очистки и замены адресов.
// В типе входа нет заметок для сотрудников, замечаний рецензентов, комментариев и оценок читателей, автора, истории
// версий, источников статьи и глоссария: их нельзя передать по ошибке.

/** Адрес внутри текста (ссылка, почта, голый домен): в модель не уходит, на его месте метка. */
const ADDRESSES = [
  /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/giu,
  /(?<![\p{L}\p{N}@._/-])(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,63}(?:\/[^\s<>"'«»]*)?(?![\p{L}\p{N}_-])/giu,
];
const ADDRESS_LABEL = '[ссылка]';
/** Версия Smartup в атрибуте: только цифры и точки, не длиннее 20 знаков (как PRODUCT_VERSION_PATTERN). */
const VERSION_MAX = 20;

type Term = { term: string; label: string; stem?: boolean };
const NO_REDACTION: Redaction = { clientNames: [], staffNames: [], orgTerms: [] };
function redactionTerms(redaction: Redaction): Term[] {
  return [
    ...redaction.clientNames.map((term) => ({ term, label: REDACTED.client })),
    ...redaction.staffNames.map((term) => ({ term, label: REDACTED.staff })),
    ...orgRedactions(redaction.orgTerms, REDACTED.org),
  ];
}

/**
 * Текст блока для модели: имена и организация меткой, затем почта и телефоны (почта содержит домен), затем адреса,
 * затем экранирование.
 */
function text(value: string, terms: readonly Term[]): string {
  let out = sanitizeForAi(terms.length > 0 ? redactTerms(scanText(value), terms) : value);
  for (const regex of ADDRESSES) out = out.replace(regex, ADDRESS_LABEL);
  return escapeData(out);
}

const quoted = (value: string) => escapeData(value).replace(/"/g, '&quot;');
const attr = (value: string | null) => quoted((value ?? '').slice(0, VERSION_MAX));

/**
 * Данные проверки качества: <quality_article> с видом, языком, версией статьи и текущей версией Smartup (пусто, если
 * не заданы), затем <title>, <summary> и блоки <block id kind> по порядку документа.
 */
export function assembleQualityData(input: {
  type: ArticleType;
  locale: Locale;
  productVersion: string | null;
  currentVersion: string | null;
  blocks: readonly QualityBlock[];
  redaction?: Redaction;
}): string {
  const terms = redactionTerms(input.redaction ?? NO_REDACTION);
  const title = input.blocks.find((block) => block.kind === 'title')?.text ?? '';
  const summary = input.blocks.find((block) => block.kind === 'summary')?.text ?? '';
  const lines = [
    `<quality_article type="${attr(input.type)}" locale="${attr(input.locale)}" product_version="${attr(input.productVersion)}" current_version="${attr(input.currentVersion)}">`,
    `<title>${text(title, terms)}</title>`,
    `<summary>${text(summary, terms)}</summary>`,
    ...input.blocks.filter((block) => block.kind !== 'title' && block.kind !== 'summary').map((block) => `<block id="${quoted(block.id)}" kind="${block.kind}">${text(block.text, terms)}</block>`),
    '</quality_article>',
  ];
  return lines.join('\n');
}

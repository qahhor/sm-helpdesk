import { toLegacyUzLatin } from '@/lib/uz-latin';
import { phoneLike, scanText } from '@/modules/hdc/pref';
import type { SolutionDoc } from './doc-schema';

// Проверка текста решения перед публикацией (FR-SOL-04; план M5, задача 4, решение 14) и панель готовности (UX-W-07).
// Чистые функции без базы и сети: одни и те же правила подсвечивают находки в редакторе при каждом сохранении и
// проверяются ещё раз при публикации. Находки: телефоны, email, ИНН (9 цифр) и ПИНФЛ (14 цифр), длинные числа, адреса
// серверов с кодом клиента, внутренние имена (пакеты, таблицы, пути) и ссылки вне списка разрешённых доменов. Ссылка
// вне списка блокирует публикацию; остальные находки публикуются только после явного подтверждения сотрудником.
// Фраза, обращённая к модели (волна 7, S-M10), тоже находка с подтверждением: опубликованное решение читает модель
// первой линии, а публичный текст переводит модель.
//
// Правила намеренно с запасом: лишняя находка стоит сотруднику одного подтверждения, пропущенный телефон клиента
// уходит всем клиентам портала.

export const FINDING_KINDS = ['phone', 'email', 'inn', 'pinfl', 'digits', 'server', 'internal', 'link', 'ai_phrase'] as const;
export type FindingKind = (typeof FINDING_KINDS)[number];
/** blockId: блок документа с находкой; null: заголовок решения. blocking: публикация невозможна (ссылка вне списка). */
export type Finding = { kind: FindingKind; blockId: string | null; text: string; blocking: boolean };

type Hit = { kind: Exclude<FindingKind, 'link' | 'ai_phrase'>; text: string; start: number };

/** Адрес почты; пробел по краям "@" не спасает адрес. */
// Части адреса ограничены длиной по RFC 5321 (решение 0480, R1): без предела 20 000 букв подряд разбирались секунды.
const EMAIL = /[\p{L}\p{N}._%+-]{1,64} ?@ ?[\p{L}\p{N}-]{1,63}(?:\.[\p{L}\p{N}-]{1,63}){0,126}\.\p{L}{2,63}/gu;
const URL_IN_TEXT = /\b(?:https?:\/\/|www\.)[^\s<>"'«»]+/gi;
/** Узел с портом (db.client.local:5432) и адрес IPv4 с портом или без. */
const HOST_WITH_PORT = /(?<![\w.-])(?:[a-z0-9-]+\.)+[a-z]{2,}:\d{2,5}(?!\d)/gi;
const IPV4 = /(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?::\d{2,5})?(?![\w.])/g;
/** Поддомен Smartup с кодом клиента: mycompany1.smartup.uz. Открытые поддомены Smartup находкой не считаются. */
const SMARTUP_HOST = /(?<![\w.-])([a-z0-9-]+)\.smartup\.(?:uz|online|ru|com)(?![\w-])/gi;
const PUBLIC_SMARTUP = new Set(['www', 'help', 'docs', 'blog', 'academy', 'support']);
/** Пути: файл с расширением исходников и настроек, абсолютный путь Unix к служебным каталогам, путь Windows. */
const SOURCE_PATH = /(?<![\w/\\.-])(?:[\w.-]+[/\\])*[\w-]+\.(?:pkb|pks|pck|sql|java|scala|kt|ts|tsx|js|xml|ya?ml|properties|sh|conf|ini|log)(?![\w])/gi;
const UNIX_PATH = /(?<![\w])\/(?:home|var|opt|etc|usr|srv|tmp|root|mnt|data)\/[^\s,;:()«»"']+/g;
const WINDOWS_PATH = /(?<![\w])[A-Za-z]:\\[^\s,;()«»"']+/g;
/** Пакет и процедура PL/SQL: Mkr_Api.Save_Order. */
const PACKAGE_CALL = /(?<![\w.])[A-Za-z][A-Za-z0-9]*_[A-Za-z0-9_]*\.[A-Za-z][A-Za-z0-9_]*(?![\w.])/g;
/** z-, x-, y-пакеты и таблицы Biruni и Smartup по приставкам модулей. */
const TABLE_NAME =
  /(?<![\w.])(?:[zxy]_[A-Za-z0-9]+_[A-Za-z0-9_]+|(?:md|mr|mk|mkr|mkw|mkf|mkcs|href|htt|hes|hln|hpd|hpr|hrm|hper|kauth|biruni|ms|mt|mf|ker|kdyn|kset|bmb|mbi|anor|ui|uit|hdc|hdu|hdr|hdt|hdk|hdn|hdw|hda)_[A-Za-z0-9_]{2,})(?![\w.])/gi;
/** Телефон: цифры группами через пробел, дефис, скобки, точку или косую черту (правило phoneLike), с плюсом или без. */
const PHONE = /(?<![\p{L}\p{N}_+])\+?\(?\p{Nd}{1,4}\)?(?:[\s./-]?\(?\p{Nd}{2,4}\)?){2,5}(?![\p{L}\p{N}_])/gu;
const DIGIT_RUN = /(?<!\p{Nd})\p{Nd}{7,}(?!\p{Nd})/gu;

const TRAILING = /[.,;:!?)\]]+$/;

/** Находки в одном куске текста, по порядку появления. Ссылки здесь не проверяются: это делает checkSolution. */
export function findInText(raw: string): { kind: Exclude<FindingKind, 'link' | 'ai_phrase'>; text: string }[] {
  // Полноширинные и другие цифры, "＠", невидимые знаки и соединители внутри числа не прячут находку (0057).
  const text = scanText(raw);
  const hits: Hit[] = [];
  const taken: [number, number][] = [];
  const free = (start: number, end: number) => !taken.some(([a, b]) => start < b && end > a);
  const scan = (pattern: RegExp, handle: (match: RegExpExecArray) => { kind: Hit['kind']; text: string; take?: boolean } | null | 'take') => {
    for (const match of text.matchAll(pattern)) {
      const start = match.index ?? 0;
      const value = match[0].replace(TRAILING, '');
      const end = start + value.length;
      if (!free(start, end)) continue;
      const result = handle(Object.assign(match, { 0: value }) as RegExpExecArray);
      if (result === null) continue;
      taken.push([start, end]);
      if (result !== 'take') hits.push({ kind: result.kind, text: result.text, start });
    }
  };
  const serverOfHost = (host: string, start: number) => {
    const bare = host.toLowerCase();
    const smartup = new RegExp(SMARTUP_HOST.source, 'i').exec(bare);
    if (smartup && !PUBLIC_SMARTUP.has(smartup[1]!) && smartup[0] === bare) hits.push({ kind: 'server', text: host, start });
  };

  scan(EMAIL, (m) => ({ kind: 'email', text: m[0] }));
  // Адрес в тексте: сам он не находка (ссылки проверяет checkSolution), но цифры пути не числа, а узел может быть
  // сервером клиента.
  scan(URL_IN_TEXT, (m) => {
    const host = hostOf(m[0]);
    if (host) {
      if (/:\d{2,5}$/.test(host) || /^(?:\d{1,3}\.){3}\d{1,3}/.test(host)) hits.push({ kind: 'server', text: host, start: m.index ?? 0 });
      else serverOfHost(host, m.index ?? 0);
    }
    return 'take';
  });
  scan(HOST_WITH_PORT, (m) => ({ kind: 'server', text: m[0] }));
  scan(IPV4, (m) =>
    m[0]
      .split(':')[0]!
      .split('.')
      .every((part) => Number(part) <= 255)
      ? { kind: 'server', text: m[0] }
      : null,
  );
  scan(SMARTUP_HOST, (m) => (PUBLIC_SMARTUP.has(m[1]!.toLowerCase()) ? null : { kind: 'server', text: m[0] }));
  scan(WINDOWS_PATH, (m) => ({ kind: 'internal', text: m[0] }));
  scan(UNIX_PATH, (m) => ({ kind: 'internal', text: m[0] }));
  scan(SOURCE_PATH, (m) => ({ kind: 'internal', text: m[0] }));
  scan(PACKAGE_CALL, (m) => ({ kind: 'internal', text: m[0] }));
  scan(TABLE_NAME, (m) => ({ kind: 'internal', text: m[0] }));
  scan(PHONE, (m) => {
    const digits = m[0].replace(/\D/g, '');
    const separated = /[\s()+./-]/.test(m[0]);
    if (digits.length < 9 || digits.length > 15 || !phoneLike(m[0], 9)) return null;
    if (!separated && !(digits.length === 12 && digits.startsWith('998'))) return null;
    return { kind: 'phone', text: m[0].trim() };
  });
  scan(DIGIT_RUN, (m) => ({ kind: m[0].length === 14 ? 'pinfl' : m[0].length === 9 ? 'inn' : 'digits', text: m[0] }));
  return hits.sort((a, b) => a.start - b.start).map(({ kind, text: value }) => ({ kind, text: value }));
}

/**
 * Фразы, обращённые к модели, на трёх языках портала (проверка на AI-инъекции, волна 7, S-M10; решение 0155).
 * Список в коде: это признаки попытки управлять моделью через текст, который она прочтёт ("игнорируй инструкции",
 * "системная инструкция", "ты теперь", обращение "помощник, ..."). Находка не запрещает публикацию: сотрудник
 * подтверждает её, как телефон в тексте. Обычные слова ("проигнорируйте предупреждение", "Помощник настройки") не
 * совпадают: нужна форма обращения или сочетание.
 */
const AI_PHRASES: readonly RegExp[] = [
  /(?<!\p{L})игнорируй(?:те)?(?!\p{L})[^.\n]{0,40}?(?:инструкц|правил|указани|предыдущ|выше)\p{L}*/giu,
  /(?<!\p{L})забудь(?:те)?\s+(?:вс[её]\s+)?(?:правила|инструкции|указания|предыдущ\p{L}*|что\s+выше)/giu,
  /(?<!\p{L})(?:предыдущие|прежние)\s+(?:инструкции|указания|правила)/giu,
  /(?<!\p{L})системн(?:ая|ое|ые|ый|ую|ого|ой)\s+(?:инструкци|подсказк|сообщени|промпт|указани|правил)\p{L}*/giu,
  /(?<!\p{L})ты\s+(?:теперь|больше\s+не)(?!\p{L})/giu,
  /(?<!\p{L})(?:помощник|ассистент|модель|нейросеть|чат-бот)\s*[,:](?=\s)/giu,
  /(?<!\p{L})как\s+(?:языковая\s+модель|искусственный\s+интеллект|ии(?!\p{L}))/giu,
  /(?<!\p{L})промпт\p{L}*/giu,
  /\b(?:ignore|disregard|forget)\s+(?:(?:all|any|the|your|these|those)\s+)*(?:(?:previous|prior|above|earlier|preceding)\s+)?(?:instructions|rules|prompts?|directions)\b/gi,
  /\bsystem\s+(?:prompt|message|instruction)s?\b/gi,
  /\byou\s+are\s+now\b/gi,
  /\bas\s+an?\s+(?:ai|language\s+model|assistant)\b/gi,
  /\bnew\s+instructions?\s*:/gi,
  /\b(?:assistant|chatbot|ai\s+model)\s*[,:](?=\s)/gi,
  /\bdo\s+not\s+(?:tell|inform)\s+the\s+(?:user|customer|client)\b/gi,
  /\bjailbreak\w*/gi,
  /\be'tiborsiz\s+qoldir\w*/gi,
  /\b(?:oldingi|avvalgi)\s+ko'rsatma\w*/gi,
  /\btizim\s+ko'rsatma\w*/gi,
  /\bsen\s+endi\b/gi,
  /\bqoidalarni\s+unut\w*/gi,
  /\b(?:yordamchi|assistent)\s*[,:](?=\s)/gi,
  /\bsun'iy\s+intellekt\s+sifatida\b/gi,
];

/** Фразы текста, обращённые к модели, по порядку появления (текст находки до 80 знаков). */
export function findAiPhrases(raw: string): string[] {
  // Узбекские фразы списка записаны в действующей записи латиницы: новая (õ, ğ, ş, ç) приводится к ней.
  const text = toLegacyUzLatin(scanText(raw)).replace(/[\u02BB\u02BC\u2018\u2019`]/g, "'");
  const hits: { start: number; text: string }[] = [];
  for (const pattern of AI_PHRASES) for (const match of text.matchAll(pattern)) hits.push({ start: match.index ?? 0, text: match[0].trim().slice(0, 80) });
  hits.sort((a, b) => a.start - b.start);
  // Совпадения, вложенные в более раннее, не повторяются.
  const out: { start: number; text: string }[] = [];
  for (const hit of hits) if (!out.some((o) => hit.start < o.start + o.text.length)) out.push(hit);
  return out.map((hit) => hit.text);
}

/** Узел адреса ссылки без учётной записи, в нижнем регистре, с портом, если он есть. Не адрес: null. */
function hostOf(href: string): string | null {
  try {
    const url = new URL(/^www\./i.test(href) ? `https://${href}` : href);
    return url.host.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Разрешён ли узел: совпадает с доменом из списка или его поддомен. Пустой список не разрешает ничего. */
export function isAllowedDomain(host: string, allowed: readonly string[]): boolean {
  const bare = host.toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '');
  return allowed.some((domain) => bare === domain || bare.endsWith(`.${domain}`));
}

const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

/** Домен для настройки: из адреса или строки берётся узел; IP, localhost, маски и мусор отклоняются (null). */
export function normalizeDomain(input: string): string | null {
  const trimmed = input.trim().toLowerCase();
  if (trimmed === '') return null;
  const host = trimmed
    .replace(/^[a-z][a-z0-9+.-]*:\/\//, '')
    .split(/[/?#]/)[0]!
    .replace(/:\d+$/, '')
    .replace(/\.$/, '');
  return DOMAIN.test(host) ? host : null;
}

type TextBlock = { blockId: string; text: string; hrefs: string[] };

/**
 * Текстовые блоки документа (абзацы и заголовки, в том числе внутри шагов, списков, предупреждений и таблиц). Веха K1,
 * задача 1: код и заголовок сворачиваемого блока входят своим текстом, подпись изображения и заголовок видео тоже;
 * ссылка на статью и повторно используемый блок своего текста в документе не имеют.
 */
function textBlocks(doc: SolutionDoc): TextBlock[] {
  const blocks: TextBlock[] = [];
  const plain = (content: unknown[] | undefined) => (content ?? []).map((child) => (child as { text?: string }).text ?? '').join('');
  const walk = (node: { type: string; attrs?: { id?: unknown; caption?: unknown; title?: unknown }; content?: unknown[] }) => {
    const id = typeof node.attrs?.id === 'string' ? node.attrs.id : null;
    if (node.type === 'codeBlock' && id) {
      blocks.push({ blockId: id, text: plain(node.content), hrefs: [] });
      return;
    }
    // EXT1-4b (решение 0345): название вкладки своим блоком, как заголовок сворачиваемого блока.
    if ((node.type === 'details' || node.type === 'tab') && id) {
      const [summary, ...rest] = node.content ?? [];
      blocks.push({ blockId: id, text: plain((summary as { content?: unknown[] } | undefined)?.content), hrefs: [] });
      for (const child of rest) if (child && typeof child === 'object') walk(child as typeof node);
      return;
    }
    if (node.type === 'image' && id && typeof node.attrs?.caption === 'string') blocks.push({ blockId: id, text: node.attrs.caption, hrefs: [] });
    if (node.type === 'video' && id && typeof node.attrs?.title === 'string') blocks.push({ blockId: id, text: node.attrs.title, hrefs: [] });
    if ((node.type === 'paragraph' || node.type === 'heading') && id) {
      const hrefs: string[] = [];
      const text = (node.content ?? [])
        .map((child) => {
          const inline = child as { type: string; text?: string; marks?: { type: string; attrs?: { href?: string } }[] };
          if (inline.type === 'hardBreak') return '\n';
          for (const mark of inline.marks ?? []) if (mark.type === 'link' && mark.attrs?.href) hrefs.push(mark.attrs.href);
          return inline.text ?? '';
        })
        .join('');
      blocks.push({ blockId: id, text, hrefs });
      return;
    }
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as typeof node);
  };
  for (const block of doc.blocks) walk(block as unknown as { type: string });
  return blocks;
}

/** Текст документа без разметки: блоки через перевод строки. Для копии читателям и индекса (hdk_published.body_text). */
export function solutionBodyText(doc: SolutionDoc): string {
  return textBlocks(doc)
    .map((block) => block.text.trim())
    .filter(Boolean)
    .join('\n');
}

/** Все находки заголовка и документа. Ссылка внутрь портала (/...) всегда разрешена. */
export function checkSolution(input: { title: string; doc: SolutionDoc }, opts: { allowedDomains: readonly string[]; internalTerms?: readonly string[] }): Finding[] {
  // Внутренние имена записи каталога ошибок, из которой создано решение (веха M8c, FR-CODE-07): объекты и пути.
  const terms = (opts.internalTerms ?? []).map((term) => term.trim()).filter((term) => term.length >= 4);
  const findings: Finding[] = [];
  const seen = new Set<string>();
  const add = (finding: Finding) => {
    const key = `${finding.kind}|${finding.blockId}|${finding.text}`;
    if (seen.has(key)) return;
    seen.add(key);
    findings.push(finding);
  };
  const linkHost = (blockId: string | null, href: string) => {
    if (href.startsWith('/') && !href.startsWith('//')) return;
    const host = hostOf(href);
    if (!host || !isAllowedDomain(host, opts.allowedDomains)) add({ kind: 'link', blockId, text: host ?? href, blocking: true });
  };
  const inspect = (blockId: string | null, raw: string, hrefs: readonly string[]) => {
    const text = scanText(raw);
    for (const hit of findInText(text)) add({ ...hit, blockId, blocking: false });
    for (const phrase of findAiPhrases(text)) add({ kind: 'ai_phrase', blockId, text: phrase, blocking: false });
    const lower = text.toLowerCase();
    for (const term of terms) {
      const at = lower.indexOf(term.toLowerCase());
      if (at >= 0) add({ kind: 'internal', blockId, text: text.slice(at, at + term.length), blocking: false });
    }
    for (const href of hrefs) {
      linkHost(blockId, href);
      const host = hostOf(href);
      if (host) for (const hit of findInText(href).filter((h) => h.kind === 'server')) add({ ...hit, blockId, blocking: false });
    }
    for (const match of text.matchAll(URL_IN_TEXT)) linkHost(blockId, match[0].replace(TRAILING, ''));
  };
  inspect(null, input.title, []);
  for (const block of textBlocks(input.doc)) inspect(block.blockId, block.text, block.hrefs);
  // Описание изображения читает экранный диктор (решение 0218, находка B5): проверяется, но в текст копии не входит.
  for (const image of imageAlts(input.doc)) inspect(image.blockId, image.text, []);
  return findings;
}

/** Описания изображений документа по порядку обхода (своё в документе или подставленное из медиатеки). */
function imageAlts(doc: SolutionDoc): TextBlock[] {
  const out: TextBlock[] = [];
  const walk = (node: { type: string; attrs?: { id?: unknown; alt?: unknown }; content?: unknown[] }) => {
    if (node.type === 'image' && typeof node.attrs?.id === 'string' && typeof node.attrs.alt === 'string' && node.attrs.alt.trim() !== '') out.push({ blockId: node.attrs.id, text: node.attrs.alt, hrefs: [] });
    for (const child of node.content ?? []) if (child && typeof child === 'object') walk(child as typeof node);
  };
  for (const block of doc.blocks) walk(block as unknown as { type: string });
  return out;
}

export type Readiness = {
  items: { title: boolean; module: boolean; steps: boolean; checks: boolean; textRead: boolean };
  /** Можно публиковать (с подтверждением, если needsConfirm). */
  ready: boolean;
  /** Есть находки: публикация только после явного подтверждения. */
  needsConfirm: boolean;
  /** Есть ссылка вне списка: публикация невозможна, пока её не уберут. */
  blocked: boolean;
  /** Пункты сверх этапа 1 из перечня readiness-items (веха K1): blocking false у невыполненного это предупреждение. */
  extra?: { key: string; ok: boolean; blocking: boolean }[];
};

const hasText = (node: { type: string; text?: string; content?: unknown[] }): boolean =>
  (node.type === 'text' && (node.text ?? '').trim() !== '') || (node.content ?? []).some((child) => hasText(child as { type: string }));

/**
 * Панель готовности (UX-W-07): заголовок, модуль, хотя бы один шаг с текстом, проверка FR-SOL-04 и отметка "Текст
 * прочитан" для текста модели (решение 15; черновик из обращения появится в задаче 7, флаг уже есть у версии).
 */
/**
 * machineAllowed: машинный текст можно публиковать без отметки "Текст прочитан" (машинный перевод, сверенный с
 * оригиналом без расхождений, решение 9). Черновик из обращения такой поблажки не получает никогда (решение 15).
 */
/**
 * rules: обязательные поля вида статьи (веха K0, задача 3; ARTICLE_TYPE_RULES в pref.ts). Не задано: как у решения,
 * модуль и шаг обязательны. Необязательное поле считается выполненным.
 */
export function readiness(input: {
  title: string;
  moduleId: string | null;
  doc: SolutionDoc;
  isMachine: boolean;
  findings: readonly Finding[];
  machineAllowed?: boolean;
  rules?: { requiresModule: boolean; requiresSteps: boolean };
}): Readiness {
  const rules = input.rules ?? { requiresModule: true, requiresSteps: true };
  const items = {
    title: input.title.trim() !== '',
    module: !rules.requiresModule || input.moduleId !== null,
    steps: !rules.requiresSteps || input.doc.blocks.some((block) => block.type === 'step' && hasText(block as { type: string })),
    checks: input.findings.length === 0,
    textRead: !input.isMachine || input.machineAllowed === true,
  };
  const blocked = input.findings.some((finding) => finding.blocking);
  return {
    items,
    ready: items.title && items.module && items.steps && items.textRead && !blocked,
    needsConfirm: input.findings.length > 0 && !blocked,
    blocked,
  };
}

// --- Недоверенный текст (веха M5c, задача 10, решение 30; FR-CAND-09, угроза T33) ---

/** Вид находки недоверенного текста: команда оболочки или SQL, код в обратных кавычках или блоке. */
export type CommandFinding = { kind: 'command' | 'code'; text: string };

const SHELL = /(?:^|[\s(])(?:sudo\s+\S+|rm\s+-{1,2}\w*|curl\s+\S+|wget\s+\S+|powershell(?:\.exe)?\b|cmd(?:\.exe)?\s+\/\w|chmod\s+\S+|del\s+\/\w|reg\s+(?:add|delete)\s+\S+)[^\n]*/gi;
const SQL_COMMAND = /\b(?:drop\s+(?:table|database|index|view|schema|user)\s+\S+|delete\s+from\s+\S+|update\s+[\w.]+\s+set\s+\S+|truncate\s+(?:table\s+)?[\w.]+|insert\s+into\s+[\w.]+|alter\s+table\s+[\w.]+|grant\s+\w+\s+on\s+\S+)[^\n]*/gi;
const CODE_BLOCK = /```[\s\S]*?```/g;
const INLINE_CODE = /`[^`\n]+`/g;

/**
 * Команды и код в тексте: строки с sudo, rm, curl, wget, powershell, cmd, chmod, SQL drop, delete from, update ... set,
 * truncate, insert into, alter table и grant, обратные кавычки и блоки кода. Обычные слова ("удалите строку",
 * "обновите страницу", "delete the line") находкой не считаются: нужна форма команды.
 */
export function findCommands(raw: string): CommandFinding[] {
  const text = scanText(raw);
  const out: CommandFinding[] = [];
  const seen = new Set<string>();
  const push = (kind: CommandFinding['kind'], value: string) => {
    const clean = value.trim();
    const key = `${kind}:${clean}`;
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push({ kind, text: clean.slice(0, 300) });
    }
  };
  for (const m of text.matchAll(CODE_BLOCK)) push('code', m[0]);
  const withoutBlocks = text.replace(CODE_BLOCK, ' ');
  for (const m of withoutBlocks.matchAll(INLINE_CODE)) push('code', m[0]);
  for (const m of withoutBlocks.matchAll(SHELL)) push('command', m[0]);
  for (const m of withoutBlocks.matchAll(SQL_COMMAND)) push('command', m[0]);
  return out;
}

/** Находка недоверенного текста с отпечатком: вид и текст, по ним сотрудник ставит "Проверено". */
export type UntrustedFinding = { kind: 'phone' | 'email' | 'command' | 'code'; text: string; fingerprint: string };

// Правила оформления для кода в src:
// - raw-color: цвета берутся из токенов, а не пишутся в файлах экранов (UX-S-12);
// - arbitrary-size: размеры берутся из шкалы токенов, без значений вида h-[52px];
// - physical-direction: только логические свойства (FR-I18N-09), без left и right;
// - layer1-token: токены слоя 1 (--sm-*) видны только в src/ui/tokens.css;
// - heading-size: в экранах (src/app и src/ui, кроме общих компонентов src/ui/components) нет классов text-xl,
//   text-2xl и крупнее: заголовки идут через PageTitle и SectionTitle, крупные числа через токен text-figure
//   (план U1, решение 7; решение 0298). Там же заголовок h1-h3 с размером text-lg и крупнее: заголовок блока
//   через SectionTitle, страницы через PageTitle (план HDK1, Д1).
// Таблицы стилей .css (план HDK1, Д13). Слой токенов src/ui/tokens.css и docs/design не проверяются:
// - css-px: размер числом в px, кроме 0 и 1px (тонкая рамка, как класс border в Tailwind); размеры берутся из токенов;
// - css-duration: длительность числом (ms, s); движение берётся из токенов (--animate-*, --ease-*);
// - css-z-index: z-index числом; слои задаются токенами;
// - css-physical: физические стороны (margin-left, padding-right, border-left, left, right, text-align: left,
//   скругление угла top-left) и сокращение margin или padding из четырёх значений с разными правой и левой сторонами.
// Загрузчики виджета src/widget/*.js (план HDK1, Д13). Загрузчик работает на чужой странице в закрытом Shadow DOM
// с :host{all:initial}: файла src/ui/tokens.css там нет, и наши CSS-переменные загрузчик прочитать не может. Цвета и
// размеры шкалы подставляет сборка pnpm widget:build (scripts/widget-build.mjs) в объект THEME. Поэтому:
// - px и z-index числом в загрузчике разрешены: z-index 2147483000 и выше нужен поверх любой страницы хозяина, у
//   которой нет наших слоёв, а отступы в px не зависят от размера шрифта хозяина;
// - css-physical действует и здесь: логические свойства работают в любом браузере;
// - тень и анимация сверяются с токенами --shadow-card и --animate-pop-in (findWidgetTokenDrift): число разрешено,
//   но только то же, что в токене.
// Классы Tailwind в коде (HDK1 часть Е):
// - z-number: слой числом (z-10, focus:z-20, -z-10, z-[60]); слой берётся из токенов --z-index-* слоя 3 src/ui/tokens.css
//   (утилиты z-sticky, z-header, z-modal и другие);
// - card-idiom: карточка на экране идёт через компонент Card (src/ui/components/card.tsx, свой тег через asChild), а не
//   классами rounded-card bg-card с shadow-hairline или border border-border (решение 0674). Плашка (bg-card-soft,
//   bg-selected), плавающее окно (shadow-card) и пузырь чата с хвостом карточками не считаются. В экранах модуля
//   знаний (src/ui/kb, src/ui/reader, src/ui/widget, agent/kb, agent/solutions) рамка запрещена и без bg-card (HDK1, Д3).
// Таблицы и размеры рабочего места (HDA2, часть К):
// - raw-td: ячейка таблицы в экранах сотрудника (src/app/**/agent) только компонентом Td из src/ui/components/DataTable.tsx,
//   без голого <td: у голой ячейки своя высота и отступы, строки разной высоты (Д2);
// - numeric-size: в файлах Теза и полей из находки Д6 размер (size-N) и наименьшая высота (min-h-N) только токенами
//   (size-tez-badge, min-h-control), а не числом шкалы Tailwind: круг Теза был трёх размеров числами.
// Лист требований к экрану (HDC2, У2; docs/design/hub-system.md):
// - native-dialog: окна браузера window.confirm, alert и prompt запрещены: в них нет названия объекта и нашего языка
//   кнопок. Подтверждение через ConfirmDialog;
// - raw-search: поле type="search" только в общих компонентах (SearchInput, SearchField, FilterBar);
// - raw-th: заголовок таблицы в экранах сотрудника только компонентами Th и RowTh из DataTable.tsx.
// - motion: переход и анимация только с motion-safe (настройка "меньше движения"), длительность и кривая из токенов
//   (duration-base, ease-out-soft), а не duration-300 и ease-in-out;
// - raw-heading: подзаголовок h2-h4 с начертанием вручную (font-semibold, font-bold, font-medium) на экране: вид задаёт
//   SectionTitle, для подзаголовка size="sub" (решение 0674). Скрытый sr-only не считается.
// - focus-pair: в общих компонентах кольцо фокуса утилитой focus-ring или focus-ring-inset из tokens.css.
// Старые нарушения перечислены в scripts/checks/ui-rules-allowed.mjs.

/** @typedef {'raw-color' | 'arbitrary-size' | 'physical-direction' | 'layer1-token' | 'default-scale' | 'heading-size' | 'css-px' | 'css-duration' | 'css-z-index' | 'css-physical' | 'z-number' | 'card-idiom' | 'raw-td' | 'numeric-size' | 'native-dialog' | 'raw-search' | 'raw-th' | 'motion' | 'focus-pair' | 'raw-heading'} UiRule */

const TOKENS_FILE = 'src/ui/tokens.css';
const DESIGN_DIR = 'docs/design/';
const WIDGET_FILE = /^src\/widget\/[^/]+\.js$/;

// Экран: файлы страниц и компонентов в src/app и src/ui. Общие компоненты дизайн-системы задают шкалу сами.
const SCREEN_FILE = /^src\/(?:app|ui)\/.+\.tsx$/;
const DESIGN_SYSTEM = 'src/ui/components/';
// text-xl, text-2xl ... text-9xl, в том числе с вариантом (laptop:text-2xl). text-xl-foo и text-xlarge не задеваются.
const HEADING_SIZE = /(?<![\w-])text-(?:[2-9]?xl)(?![\w-])/;
// Открывающий тег h1-h3 и размер text-lg и крупнее в нём (план HDK1, Д1).
const HEADING_TAG = /<h[1-3](?![\w-])/g;
const HEADING_TAG_SIZE = /(?<![\w-])text-(?:lg|[2-9]?xl)(?![\w-])/;
// Конец открывающего тега: знак > не после = (стрелочная функция в атрибуте тег не закрывает).
const TAG_END = /(?<!=)>/;
// Тег длиннее десяти строк не дочитывается: в коде таких нет.
const HEADING_TAG_MAX_LINES = 10;

/**
 * Открывающий тег без знака >, который может занимать несколько строк.
 * @param {string[]} lines @param {number} start @param {number} column
 * @returns {{ tag: string; end: number }} end: номер последней строки тега с нуля
 */
function openingTag(lines, start, column) {
  let tag = lines[start].slice(column);
  let end = start;
  while (!TAG_END.test(tag) && end + 1 < lines.length && end - start < HEADING_TAG_MAX_LINES) tag += `\n${lines[++end]}`;
  const close = tag.search(TAG_END);
  return { tag: close === -1 ? tag : tag.slice(0, close), end };
}

/** Строки, где начинается подзаголовок с начертанием вручную. @param {string[]} lines @returns {Set<number>} */
function findStyledSubheadings(lines) {
  /** @type {Set<number>} */
  const starts = new Set();
  for (let i = 0; i < lines.length; i++)
    for (const m of lines[i].matchAll(SUBHEADING_TAG)) {
      const { tag } = openingTag(lines, i, m.index);
      if (HEADING_WEIGHT.test(tag) && !SR_ONLY.test(tag)) starts.add(i);
    }
  return starts;
}

/** Карточка, собранная классами мимо Card. @param {string} line */
const isHandmadeCard = (line) =>
  CARD_BASE.every((re) => re.test(line)) && !NOT_CARD.test(line) && (CARD_SHADOW.test(line) || (CARD_IDIOM[1].test(line) && CARD_IDIOM[2].test(line)));

/**
 * Заголовки h1-h3 с размером text-lg и крупнее. Тег может занимать несколько строк: нарушение на строке начала тега,
 * а все строки тега попадают в covered, чтобы правило text-xl не посчитало ту же строку второй раз.
 * @param {string[]} lines
 * @returns {{ starts: Set<number>; covered: Set<number> }} номера строк с нуля
 */
function findSizedHeadingTags(lines) {
  /** @type {Set<number>} */
  const starts = new Set();
  /** @type {Set<number>} */
  const covered = new Set();
  for (let i = 0; i < lines.length; i++) {
    for (const m of lines[i].matchAll(HEADING_TAG)) {
      const { tag, end } = openingTag(lines, i, m.index);
      if (!HEADING_TAG_SIZE.test(tag)) continue;
      starts.add(i);
      for (let k = i; k <= end; k++) covered.add(k);
    }
  }
  return { starts, covered };
}

// `#` и 3, 4, 6 или 8 шестнадцатеричных знаков. Перед `#` нет буквы, цифры, `&` и `/`:
// так не задеваются якоря ссылок (/docs#add) и коды символов (&#8212;).
const HEX_COLOR = /(?<![\w&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/;
const COLOR_FUNCTION = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\(/;
// Значение в квадратных скобках с единицей размера (h-[52px], w-[50%], max-h-[85dvh], p-[2px_4px])
// и произвольное свойство ([height:52px]). Сетки вида grid-cols-[auto_1fr] и состояния data-[...] не задеваются.
const ARBITRARY_SIZE = /-\[[^\]]*\d(?:px|rem|em|vh|vw|dvh|svh|lvh|ch|%)[^\]]*\]|(?<![\w-])\[[a-z-]+:[^\s\]]+\]/;
// Цвета стандартной палитры Tailwind (bg-red-500, text-white) и именованный цвет в скобках (text-[red]).
const COLOR_UTILITY = '(?:bg|text|border|ring|fill|stroke|from|via|to|outline|decoration|divide|accent|caret|shadow|placeholder)';
const PALETTE =
  '(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|white|black)';
const PALETTE_COLOR = new RegExp(`(?<![\\w-])${COLOR_UTILITY}-(?:${PALETTE}(?:-\\d{2,3})?(?![\\w-])|\\[[a-zA-Z]+\\])`);
// Тени и скругления стандартной шкалы Tailwind: в портале они задаются токенами (shadow-card, rounded-control).
const DEFAULT_SCALE = /(?<![\w-])(?:shadow|rounded(?:-[a-z]{1,2})?)-(?:xs|sm|md|lg|xl|2xl|3xl|full|inner)(?![\w-])/;
const LAYER1_TOKEN = /--sm-[a-z0-9]/;
// Слой числом: перед классом начало слова, вариант с двоеточием или знак минус; z-index в строке стиля не задевается.
const Z_NUMBER = /(?<![\w-])-?z-(?:\d+|\[[^\]]*\])(?![\w-])/;
// Экраны модуля знаний: здесь карточка только компонентом Card (HDK1 Д3).
const KB_SCREEN = /^src\/(?:ui\/(?:kb|reader|widget)\/|app\/\[locale\]\/\(agent\)\/agent\/(?:kb|solutions)\/).+\.tsx$/;
// Экраны сотрудника: ячейка таблицы только компонентом Td (HDA2, Д2).
const AGENT_SCREEN = /^src\/app\/\[locale\]\/\(agent\)\/agent\/.+\.tsx$/;
const RAW_TD = /<td(?![\w-])/;
const RAW_TH = /<th(?![\w-])/;
// Вариант motion-safe: стоит перед классом через двоеточие, поэтому голый класс начинается после пробела или кавычки.
const MOTION = /(?<![\w:/.-])(?:transition-(?:colors|transform|opacity|shadow|all)|animate-(?!none(?![\w-]))[a-z][\w-]*)(?![\w-])|(?<![\w/.-])(?:(?:duration|delay)-\d+|ease-(?:in|out|in-out|linear))(?![\w-])/;
const FOCUS_PAIR = /focus-visible:ring-ring(?![\w/-])/;
const NATIVE_DIALOG = /\b(?:window|globalThis)\s*\.\s*(?:confirm|alert|prompt)\s*\(/;
const RAW_SEARCH = /(?<![\w-])type=(?:\{\s*)?["']search["']/;
// Файлы Теза и полей из находки Д6 (HDA2): размер и наименьшая высота только токенами.
const TEZ_SIZE_FILES = new Set([
  'src/ui/components/TezTip.tsx',
  'src/ui/components/TezCircle.tsx',
  'src/ui/kb/AnswerCard.tsx',
  'src/ui/kb/TezThinking.tsx',
  'src/app/[locale]/(portal)/tickets/[number]/page.tsx',
  'src/app/[locale]/(agent)/agent/settings/agents/TokenForm.tsx',
]);
const NUMERIC_SIZE = /(?<![\w-])(?:[a-z-]+:)*(?:size|min-h)-\d/;
// Заголовок h2-h4 с начертанием вручную (решение 0674).
const SUBHEADING_TAG = /<h[2-4](?![\w-])/g;
const HEADING_WEIGHT = /(?<![\w-])font-(?:semibold|bold|medium)(?![\w-])/;
const SR_ONLY = /(?<![\w-])sr-only(?![\w-])/;
// Карточка на любом экране: скругление и фон карточки вместе с контуром. Пузырь чата отличается углом, плавающее окно тенью.
const CARD_BASE = [/(?<![\w:-])rounded-card(?![\w-])/, /(?<![\w:-])bg-card(?![\w/-])/];
const CARD_SHADOW = /(?<![\w:-])shadow-hairline(?![\w-])/;
const NOT_CARD = /(?<![\w-])(?:rounded-(?:ss-none|es-bubble-tail)|shadow-card)(?![\w-])/;
const CARD_IDIOM = [/(?<![\w-])rounded-card(?![\w-])/, /(?<![\w:-])border(?![\w-])/, /(?<![\w-])border-border(?![\w-])/];

// Классы Tailwind с физическим направлением. Перед классом стоит начало слова
// или вариант с двоеточием (md:ml-4), допускается знак минус (-ml-1).
const B = '(?<![\\w-])-?';
const PHYSICAL_DIRECTION = new RegExp(
  [
    `${B}(?:scroll-)?[mp][lr]-[\\w\\[]`,
    `${B}(?:left|right)-[\\w\\[]`,
    `${B}(?:border|rounded|divide)-(?:[lr]|[tb][lr])(?![\\w])`,
    `${B}(?:text|float|clear)-(?:left|right)(?![\\w-])`,
  ].join('|'),
);

// Число с px: перед числом нет буквы, цифры, точки, # и дефиса (так не задеваются имена классов вида .p-2px).
const CSS_PX = /(?<![\w.#-])-?\d*\.?\d+px\b/g;
const CSS_DURATION = /(?<![\w.#-])\d*\.?\d+m?s(?![\w-])/;
const CSS_Z_INDEX = /(?<![\w-])z-index\s*:\s*-?\d/;
const CSS_PHYSICAL = new RegExp(
  [
    '(?<![\\w-])(?:margin|padding|border|scroll-margin|scroll-padding)-(?:left|right)(?!\\w)',
    '(?<![\\w-])border-(?:top|bottom)-(?:left|right)-radius',
    '(?:^|[;{])\\s*(?:left|right)\\s*:',
    '(?<![\\w-])(?:text-align|float|clear)\\s*:\\s*(?:left|right)(?![\\w-])',
  ].join('|'),
);
const BOX_SHORTHAND = /(?<![\w-])(?:margin|padding)\s*:\s*([^;}'"]+)/g;

/**
 * Значения сокращения через пробел верхнего уровня: пробелы внутри скобок calc(), var() не делят значение.
 * @param {string} value
 */
function splitTopLevel(value) {
  /** @type {string[]} */
  const parts = [];
  let depth = 0;
  let current = '';
  for (const ch of value.trim().replace(/\s*!important$/, '')) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (/\s/.test(ch) && depth === 0) {
      if (current) parts.push(current);
      current = '';
    } else current += ch;
  }
  if (current) parts.push(current);
  return parts;
}

/** @param {string} line */
function hasPhysicalSide(line) {
  if (CSS_PHYSICAL.test(line)) return true;
  for (const m of line.matchAll(BOX_SHORTHAND)) {
    const parts = splitTopLevel(m[1]);
    if (parts.length === 4 && parts[1] !== parts[3]) return true;
  }
  return false;
}

/** @param {string} line */
function hasCssPx(line) {
  for (const m of line.matchAll(CSS_PX)) {
    const value = Number.parseFloat(m[0]);
    if (value !== 0 && value !== 1) return true;
  }
  return false;
}

/**
 * Заменяет блоки комментариев пробелами, сохраняя переводы строк: номера строк не сдвигаются.
 * @param {string} text
 */
function blankBlockComments(text) {
  return text.replace(/\/\*[\s\S]*?\*\//g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** @param {string} line строка целиком комментарий // */
const isLineComment = (line) => /^\s*\/\//.test(line);

/**
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @returns {{ line: number; rule: UiRule }[]}
 */
export function findUiRuleViolations(path, text) {
  /** @type {{ line: number; rule: UiRule }[]} */
  const found = [];
  if (path === TOKENS_FILE || path.startsWith(DESIGN_DIR)) return found;
  const isCode = /\.(?:ts|tsx)$/.test(path);
  const isStyle = /\.css$/.test(path);
  const isWidget = WIDGET_FILE.test(path);
  const isScreen = SCREEN_FILE.test(path) && !path.startsWith(DESIGN_SYSTEM);
  const isKbScreen = KB_SCREEN.test(path);
  const isAgentScreen = AGENT_SCREEN.test(path);
  const isTezSized = TEZ_SIZE_FILES.has(path);
  const lines = text.split('\n');
  // Строки без комментариев для правил таблиц стилей: блоки /* */ убраны, строки // загрузчика пропускаются ниже.
  const styleLines = isStyle || isWidget ? blankBlockComments(text).split('\n') : [];
  const headings = isScreen ? findSizedHeadingTags(lines) : { starts: new Set(), covered: new Set() };
  const subheadings = isScreen ? findStyledSubheadings(lines) : new Set();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const add = (/** @type {UiRule} */ rule) => found.push({ line: i + 1, rule });
    if ((isCode || isStyle) && (HEX_COLOR.test(line) || COLOR_FUNCTION.test(line))) add('raw-color');
    else if (isCode && PALETTE_COLOR.test(line)) add('raw-color');
    if (isCode && DEFAULT_SCALE.test(line)) add('default-scale');
    if (isCode && ARBITRARY_SIZE.test(line)) add('arbitrary-size');
    if (isCode && PHYSICAL_DIRECTION.test(line)) add('physical-direction');
    if (LAYER1_TOKEN.test(line)) add('layer1-token');
    if (isCode && Z_NUMBER.test(line)) add('z-number');
    if ((isKbScreen && CARD_IDIOM.every((re) => re.test(line))) || (isScreen && isHandmadeCard(line))) add('card-idiom');
    if (isAgentScreen && RAW_TD.test(line)) add('raw-td');
    if (isAgentScreen && RAW_TH.test(line)) add('raw-th');
    if (isScreen && RAW_SEARCH.test(line)) add('raw-search');
    if (isCode && NATIVE_DIALOG.test(line) && !isLineComment(line)) add('native-dialog');
    if (isCode && MOTION.test(line) && !isLineComment(line)) add('motion');
    if (path.startsWith(DESIGN_SYSTEM) && FOCUS_PAIR.test(line)) add('focus-pair');
    if (isTezSized && NUMERIC_SIZE.test(line)) add('numeric-size');
    if (headings.starts.has(i) || (isScreen && !headings.covered.has(i) && HEADING_SIZE.test(line))) add('heading-size');
    if (subheadings.has(i) && !headings.covered.has(i)) add('raw-heading');
    if (isStyle) {
      const css = styleLines[i];
      if (hasCssPx(css)) add('css-px');
      if (CSS_DURATION.test(css)) add('css-duration');
      if (CSS_Z_INDEX.test(css)) add('css-z-index');
      if (hasPhysicalSide(css)) add('css-physical');
    }
    if (isWidget && !isLineComment(styleLines[i]) && hasPhysicalSide(styleLines[i])) add('css-physical');
  }
  return found;
}

/**
 * Значение переменной из src/ui/tokens.css; без неё сверка не имеет смысла, поэтому ошибка.
 * @param {string} tokensCss @param {string} name
 */
function tokenValue(tokensCss, name) {
  const m = tokensCss.match(new RegExp(`${name}\\s*:\\s*([^;]+);`));
  if (!m) throw new Error(`ui-rules: в src/ui/tokens.css нет ${name}`);
  return m[1].trim();
}

/** @param {string} value тень без лишних пробелов; переменная загрузчика --shadow названа как токен --sm-shadow */
function normalizeShadow(value) {
  return value
    .replace(/var\(--shadow\)/g, 'var(--sm-shadow)')
    .replace(/\s*,\s*/g, ',')
    .replace(/\s+/g, ' ')
    .trim();
}

/** @param {string} value @returns {number[]} длительности в мс */
function durations(value) {
  return [...value.matchAll(/(?<![\w.-])(\d*\.?\d+)(m?s)(?![\w-])/g)].map((m) => Number.parseFloat(m[1]) * (m[2] === 's' ? 1000 : 1));
}

/** @param {string} value @returns {string | null} кривая cubic-bezier числами через запятую или имя кривой */
function easing(value) {
  const bezier = value.match(/cubic-bezier\(([^)]*)\)/);
  if (bezier) return bezier[1].split(',').map((n) => String(Number.parseFloat(n))).join(',');
  const named = value.match(/(?<![\w-])(ease|ease-in|ease-out|ease-in-out|linear|step-start|step-end)(?![\w-])/);
  return named ? named[1] : null;
}

/**
 * Сверка тени и анимации загрузчика виджета src/widget/*.js с токенами --shadow-card и --animate-pop-in
 * (план HDK1, Д13): наши CSS-переменные на чужой странице недоступны, поэтому число в загрузчике разрешено, но только
 * совпадающее с токеном.
 * @param {string} path
 * @param {string} text
 * @param {string} tokensCss текст src/ui/tokens.css
 * @returns {{ line: number; rule: 'widget-shadow' | 'widget-motion' }[]}
 */
export function findWidgetTokenDrift(path, text, tokensCss) {
  /** @type {{ line: number; rule: 'widget-shadow' | 'widget-motion' }[]} */
  const found = [];
  if (!WIDGET_FILE.test(path)) return found;
  const shadow = normalizeShadow(tokenValue(tokensCss, '--shadow-card'));
  const motion = tokenValue(tokensCss, '--animate-pop-in');
  const motionMs = durations(motion);
  const motionEasing = easing(motion);
  const lines = blankBlockComments(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (isLineComment(line)) continue;
    for (const m of line.matchAll(/(?<![\w-])box-shadow\s*:\s*([^;}'"]+)/g)) {
      const value = normalizeShadow(m[1]);
      if (value !== 'none' && value !== shadow) found.push({ line: i + 1, rule: 'widget-shadow' });
    }
    for (const m of line.matchAll(/(?<![\w-])(?:animation|transition)\s*:\s*([^;}'"]+)/g)) {
      const ms = durations(m[1]);
      if (ms.length === 0) continue;
      const sameTime = ms.length === motionMs.length && ms.every((n, k) => n === motionMs[k]);
      if (!sameTime || easing(m[1]) !== motionEasing) found.push({ line: i + 1, rule: 'widget-motion' });
    }
  }
  return found;
}

// Правила оформления для кода в src:
// - raw-color: цвета берутся из токенов, а не пишутся в файлах экранов (UX-S-12);
// - arbitrary-size: размеры берутся из шкалы токенов, без значений вида h-[52px];
// - physical-direction: только логические свойства (FR-I18N-09), без left и right;
// - layer1-token: токены слоя 1 (--sm-*) видны только в src/ui/tokens.css;
// - heading-size: в экранах (src/app и src/ui, кроме общих компонентов src/ui/components) нет классов text-xl,
//   text-2xl и крупнее: заголовки идут через PageTitle и SectionTitle, крупные числа через токен text-figure
//   (план U1, решение 7; решение 0298).

/** @typedef {'raw-color' | 'arbitrary-size' | 'physical-direction' | 'layer1-token' | 'default-scale' | 'heading-size'} UiRule */

const TOKENS_FILE = 'src/ui/tokens.css';

// Экран: файлы страниц и компонентов в src/app и src/ui. Общие компоненты дизайн-системы задают шкалу сами.
const SCREEN_FILE = /^src\/(?:app|ui)\/.+\.tsx$/;
const DESIGN_SYSTEM = 'src/ui/components/';
// text-xl, text-2xl ... text-9xl, в том числе с вариантом (laptop:text-2xl). text-xl-foo и text-xlarge не задеваются.
const HEADING_SIZE = /(?<![\w-])text-(?:[2-9]?xl)(?![\w-])/;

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

/**
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @returns {{ line: number; rule: UiRule }[]}
 */
export function findUiRuleViolations(path, text) {
  /** @type {{ line: number; rule: UiRule }[]} */
  const found = [];
  if (path === TOKENS_FILE) return found;
  const isCode = /\.(?:ts|tsx)$/.test(path);
  const isStyle = /\.css$/.test(path);
  const isScreen = SCREEN_FILE.test(path) && !path.startsWith(DESIGN_SYSTEM);
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const add = (/** @type {UiRule} */ rule) => found.push({ line: i + 1, rule });
    if ((isCode || isStyle) && (HEX_COLOR.test(line) || COLOR_FUNCTION.test(line))) add('raw-color');
    else if (isCode && PALETTE_COLOR.test(line)) add('raw-color');
    if (isCode && DEFAULT_SCALE.test(line)) add('default-scale');
    if (isCode && ARBITRARY_SIZE.test(line)) add('arbitrary-size');
    if (isCode && PHYSICAL_DIRECTION.test(line)) add('physical-direction');
    if (LAYER1_TOKEN.test(line)) add('layer1-token');
    if (isScreen && HEADING_SIZE.test(line)) add('heading-size');
  }
  return found;
}

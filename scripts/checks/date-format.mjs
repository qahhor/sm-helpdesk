// Проверка date-format (план W10-ux, задача 5; решение 0194; ТЗ 8.13, FR-I18N-08): дату в текст для человека
// превращает только src/i18n/format.ts (на страницах сервера через getDates() из src/i18n/dates.ts). В остальном
// коде src запрещены форматтер дат next-intl (format.dateTime, relativeTime, dateTimeRange), toLocale*String,
// new Intl.DateTimeFormat, new Intl.RelativeTimeFormat, formatRange (ICU ставит U+2013) и ключи dateStyle и timeStyle.
// Машинные записи (ключ дня, разбор пояса, проверка имени пояса) перечислены ниже с причиной.

export const DATE_HOME = 'src/i18n/format.ts';

/** Файлы с машинной записью даты: не для чтения человеком. Новый файл попадает сюда только с причиной. */
/** @type {Record<string, string>} */
export const DATE_FORMAT_ALLOWED = {
  'src/modules/hdt/metrics-util.ts': 'ключ дня en-CA для группировки и ячейки CSV ГГГГ-ММ-ДД ЧЧ:ММ (решение 0188, пункт 3)',
  'src/modules/hdt/sla.ts': 'разбор стенного времени пояса календаря для расчёта сроков',
  'src/modules/hdu/api/orgs.ts': 'сегодняшняя дата ГГГГ-ММ-ДД для сравнения со сроком договора',
  'src/modules/hdk/freshness.ts': 'дата ГГГГ-ММ-ДД по Ташкенту для срока последующей проверки по рабочим дням (решение 0213)',
  'src/modules/hdr/input.ts': 'проверка имени часового пояса: Intl бросает ошибку на неизвестный пояс',
  'src/cli/seed-pilot-schema.ts': 'проверка имени часового пояса в настройках пилота',
  'src/i18n/time-zone.ts': 'проверка имени пояса из куки hub_tz и пояс устройства: Intl бросает ошибку на неизвестный пояс (веха CA, решение 0313)',
  'src/app/[locale]/(agent)/agent/settings/audit/query.ts': 'смещение пояса и значение поля ввода даты фильтра журнала (ГГГГ-ММ-ДД)',
  'src/app/[locale]/(agent)/agent/settings/sla/page.tsx': 'год и месяц по поясу календаря для выбора месяца праздников',
  'src/app/[locale]/(agent)/agent/settings/sla/TermsTab.tsx': 'дата ближайшей пятницы по поясу календаря для поля проверки сроков',
  'src/app/[locale]/datetime-input.ts': 'значение поля datetime-local (ГГГГ-ММ-ДДTЧЧ:ММ) по Ташкенту у объявлений и сбоя: машинная запись для поля ввода (план HDP1, часть А, К2)',
  'src/modules/hdk/feed.ts': 'дата RFC 822 в ленте RSS (pubDate, lastBuildDate): машинная запись по формату RSS 2.0, читает программа ленты (веха K3, задача Г2)',
};

const RULE = 'date-format';
const FORMATTER = /\b(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:getFormatter|useFormatter)\(/g;
const FORMATTER_IN_LIST = /\[([^\]]*)\]\s*=\s*await\s+Promise\.all\(\[([^\]]*)\]\)/g;
const DATES = /\b(?:const|let)\s+(\w+)\s*=\s*await\s+getDates\(/g;
const DATE_TIME_CALL = /(\w+|\))\s*\??\.\s*dateTime\(/g;

/** Всегда запрещённые записи. */
const PATTERNS = [
  /\.relativeTime\(/,
  /\.dateTimeRange\(/,
  /\.toLocale(?:Date|Time)?String\(/,
  // Пробелы вокруг точки и перед скобкой, обращение по ключу Intl['DateTimeFormat'] (проверка K0, F16).
  /\bIntl\s*\??\.\s*(?:DateTimeFormat|RelativeTimeFormat)\s*\(/,
  /\bIntl\s*(?:\?\.)?\s*\[\s*['"`](?:DateTimeFormat|RelativeTimeFormat)/,
  // const { DateTimeFormat } = Intl: дальше форматтер вызывается без Intl.
  /\{[^{}]*\b(?:DateTimeFormat|RelativeTimeFormat)\b[^{}]*\}\s*=\s*(?:globalThis\s*\.\s*)?Intl\b/,
  // const { dateTime } = useFormatter(): помощники next-intl без имени форматтера.
  /\{[^{}]*\b(?:dateTime|relativeTime|dateTimeRange)\b[^{}]*\}\s*=\s*(?:await\s+)?(?:getFormatter|useFormatter)\(/,
  // Методы только у Date: текст даты по поясу сервера и на английском.
  /\.to(?:Date|Time|UTC|GMT)String\(/,
  // Дата строкой в разметке (ребёнок JSX): {d.toString()}, {d.toISOString().slice(0, 10)}. Атрибуты key={...} и
  // значения полей ввода машинные, они идут после "=" и сюда не попадают.
  /(?:^|>)\s*\{[^{}=]*\.(?:toString\(\)|toISOString\(\)(?:\.(?:slice|substring|substr)\([^)]*\))?)\s*\}/,
  /\.formatRange(?:ToParts)?\(/,
  /\b(?:dateStyle|timeStyle)\s*:/,
];

/**
 * Имена форматтера next-intl в файле: const format = await getFormatter() и [t, format] = await Promise.all([..., getFormatter()]).
 * @param {string} text
 */
function formatterNames(text) {
  /** @type {Set<string>} */
  const names = new Set();
  for (const m of text.matchAll(FORMATTER)) names.add(m[1]);
  for (const m of text.matchAll(FORMATTER_IN_LIST)) {
    const vars = m[1].split(',').map((s) => s.trim());
    const calls = m[2].split(/,(?![^(]*\))/).map((s) => s.trim());
    calls.forEach((call, i) => {
      if (/^(?:getFormatter|useFormatter)\(/.test(call) && vars[i]) names.add(vars[i]);
    });
  }
  return names;
}

/**
 * @param {string} path путь от корня репозитория
 * @param {string} text
 * @returns {{ line: number; rule: string }[]}
 */
export function findDateFormatViolations(path, text) {
  if (!/^src\/.*\.(?:ts|tsx|mts|js|jsx|mjs)$/.test(path) || path === DATE_HOME || path in DATE_FORMAT_ALLOWED) return [];
  return scan(text);
}

/** @param {string} text */
function scan(text) {
  const formatters = formatterNames(text);
  const dates = new Set([...text.matchAll(DATES)].map((m) => m[1]));
  /** @type {{ line: number; rule: string }[]} */
  const found = [];
  const lines = text.split('\n');
  let previous = '';
  for (let i = 0; i < lines.length; i++) {
    if (/^\s*(?:\/\/|\*|\/\*)/.test(lines[i])) continue;
    const code = lines[i].replace(/\/\*.*?\*\//g, '').replace(/\/\/.*$/, '');
    const direct = PATTERNS.some((p) => p.test(code));
    // Цепочка, перенесённая на следующую строку (f\n  .dateTime(d)): получатель берётся с конца предыдущей строки.
    const joined = /^\s*\??\./.test(code) ? `${previous.trimEnd()}${code.trim()}` : code;
    if (code.trim()) previous = code;
    // .dateTime( у форматтера next-intl; у результата getDates() это помощник.
    const viaFormatter = [...joined.matchAll(DATE_TIME_CALL)].some((m) => formatters.has(m[1]) || m[1] === ')' || (!dates.has(m[1]) && /format/i.test(m[1])));
    if (direct || viaFormatter) found.push({ line: i + 1, rule: RULE });
  }
  return found;
}

/**
 * Исключения, которые больше не нужны: файла нет или в нём нет ни одной записи даты.
 * @param {(path: string) => string | null} read текст файла или null
 * @returns {string[]}
 */
export function staleDateFormatExceptions(read) {
  return Object.keys(DATE_FORMAT_ALLOWED).filter((path) => {
    const text = read(path);
    return text === null || scan(text).length === 0;
  });
}

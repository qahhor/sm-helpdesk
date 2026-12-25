// Машинные проверки правил ТЗ. Запуск: node scripts/checks/run-all.mjs (входит в pnpm check).
// Печатает строки вида `путь:строка правило` и завершается с кодом 1 при любом нарушении.
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { alertsRunbookCheck } from './alerts-runbook.mjs';
import { findMissingAudit, staleAuditExemptTables } from './audit-required.mjs';
import { frCoverageCheck } from './fr-coverage.mjs';
import { importCycleViolations, isCycleChecked } from './import-cycles.mjs';
import { isModuleFile, modulePairViolations, PAIRS_FILE } from './module-pairs.mjs';
import { guidesCheck } from './guides.mjs';
import { securityDocsCheck } from './security-docs.mjs';
import { definedBreakpoints, findArbitraryBreakpoints, findDeadBreakpoints } from './breakpoints.mjs';
import { checkContrast } from './contrast.mjs';
import { cspPagesGaps } from './csp-pages.mjs';
import { findDashes, isDashCheckedFile } from './dashes.mjs';
import { findDateFormatViolations, staleDateFormatExceptions } from './date-format.mjs';
import { findNumberFormatViolations } from './number-format.mjs';
import { envVarsMissingInLaunch, missingInEnvExample } from './env-example.mjs';
import { mailTokensDrift } from './mail-tokens.mjs';
import { AI_BUTTONS, checkButtons, checkCompleteness, checkIcu, checkReform, checkTerms, checkWords } from './messages.mjs';
import { findForbiddenApis } from './forbidden-apis.mjs';
import { findPlainSubmitButtons } from './submit-button.mjs';
import { findAdminGuardCopies, staleAdminGuardAllowances } from './admin-guard.mjs';
import { systemOnRequest, systemOnRequestViolations } from './system-on-request.mjs';
import { roleCompareLines, roleCompareViolations } from './role-compare.mjs';
import { findMissingServerOnly, serverOnlyExceptionImports, staleServerOnlyExceptions } from './server-only.mjs';
import { findUiRuleViolations, findWidgetTokenDrift } from './ui-rules.mjs';
import { applyUiAllowed } from './ui-rules-allowed.mjs';
import { brandFileDrift } from './brand-files.mjs';
import { fontsOutOfDate } from '../fonts/build.mjs';
import { widgetOutOfDate } from '../widget-build.mjs';
import { decisionsIndexOutOfDate } from '../docs/decisions-index.mjs';

const root = resolve(import.meta.dirname, '../..');

/** @returns {string[]} файлы репозитория: отслеживаемые и новые, без игнорируемых */
function listFiles() {
  return execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
    .split('\0')
    .filter(Boolean);
}

/** @returns {string | null} текст файла или null для двоичного и удалённого файла */
function readText(path) {
  let buffer;
  try {
    buffer = readFileSync(resolve(root, path));
  } catch {
    return null;
  }
  return buffer.subarray(0, 8000).includes(0) ? null : buffer.toString('utf8');
}

/** @type {{ path: string; line: number; rule: string }[]} */
const violations = [];
// Точки перелома, которые действительно заданы в токенах: остальные префиксы не дают CSS (проверка интерфейса, U1).
const tokensCss = readFileSync(resolve(root, 'src/ui/tokens.css'), 'utf8');
const breakpoints = definedBreakpoints(tokensCss);
// Нарушения правил оформления: проходят через белый список старых нарушений (план HDK1, Д13).
/** @type {{ path: string; line: number; rule: string }[]} */
const uiViolations = [];
// Сработавшие исключения проверки журнала аудита: остальные записи перечня устарели (план UX7, решение 1).
/** @type {Set<string>} */
const auditExemptUsed = new Set();
// Файлы модулей для проверки циклов импорта: граф строится после обхода (план MR2, пункт Л; решение 0330).
/** @type {{ path: string; text: string }[]} */
const cycleFiles = [];
// Файлы модулей для списка пар зависимостей (план MR3, решение 0360).
/** @type {{ path: string; text: string }[]} */
const moduleFiles = [];

// Сравнения роли по файлам (план HDC2, 1.3).
/** @type {Map<string, number[]>} */
const roleCompares = new Map();
// Системные транзакции на пути запроса (план HDC2, 2.1).
/** @type {{ path: string; name: string; line: number }[]} */
const systemCalls = [];

for (const path of listFiles()) {
  const text = readText(path);
  if (text === null) continue;
  const compared = roleCompareLines(path, text);
  if (compared.length > 0) roleCompares.set(path, compared);
  for (const found of systemOnRequest(path, text)) systemCalls.push({ path, ...found });
  if (isCycleChecked(path)) cycleFiles.push({ path, text });
  if (isModuleFile(path)) moduleFiles.push({ path, text });
  if (isDashCheckedFile(path))
    for (const v of findDashes(text)) violations.push({ path, line: v.line, rule: `dash ${v.char}` });
  if (path.startsWith('src/')) {
    if (/\.(?:ts|tsx)$/.test(path)) {
      for (const v of findForbiddenApis(path, text)) violations.push({ path, line: v.line, rule: v.rule });
      for (const v of findDateFormatViolations(path, text)) violations.push({ path, line: v.line, rule: `${v.rule}: используйте getDates() или src/i18n/format.ts` });
      // Числа для человека пишет одно место (план HDC2, У2).
      for (const v of findNumberFormatViolations(path, text)) violations.push({ path, line: v.line, rule: `${v.rule}: используйте formatNumber, formatDecimal, formatPercent или formatFileSize из src/i18n/format.ts` });
      for (const v of findDeadBreakpoints(text, breakpoints)) violations.push({ path, line: v.line, rule: v.rule });
      for (const v of findArbitraryBreakpoints(text)) violations.push({ path, line: v.line, rule: v.rule });
      // Смена статуса и прав пишет журнал аудита в той же функции (аудит удобства 06.12.2026, А10).
      for (const v of findMissingAudit(path, text, auditExemptUsed)) violations.push({ path, line: v.line, rule: v.rule });
      // Проверка администратора одна, в ядре (план HDC2, 0.3).
      for (const v of findAdminGuardCopies(path, text)) violations.push({ path, line: v.line, rule: v.rule });
    }
    // Кнопка отправки в рабочем месте сотрудника - только SubmitButton (аудит удобства 06.12.2026, Р-5).
    for (const v of findPlainSubmitButtons(path, text)) violations.push({ path, line: v.line, rule: v.rule });
    for (const v of findUiRuleViolations(path, text)) uiViolations.push({ path, line: v.line, rule: v.rule });
    // Тень и анимация загрузчика виджета совпадают с токенами (план HDK1, Д13).
    for (const v of findWidgetTokenDrift(path, text, tokensCss)) uiViolations.push({ path, line: v.line, rule: v.rule });
    if (findMissingServerOnly(path, text)) violations.push({ path, line: 1, rule: 'server-only' });
    for (const spec of serverOnlyExceptionImports(path, text)) violations.push({ path, line: 1, rule: `server-only: файл из перечня исключений импортирует ${spec}` });
  }
}

const uiChecked = applyUiAllowed(uiViolations);
for (const v of uiChecked.kept) violations.push(v);

for (const v of importCycleViolations(cycleFiles, root)) violations.push(v);
for (const v of modulePairViolations(moduleFiles, JSON.parse(readFileSync(resolve(root, PAIRS_FILE), 'utf8')))) violations.push(v);

// Отдельные проверки: каждая возвращает строки с описанием нарушений.
/** @type {{ name: string; run: () => string[] | Promise<string[]> }[]} */
const extraChecks = [
  {
    // исключения проверки date-format ещё нужны: файл есть и в нём есть машинная запись даты (решение 0194)
    name: 'date-format',
    run: () => staleDateFormatExceptions(readText).map((path) => `${path}: исключение больше не нужно, снимите его в scripts/checks/date-format.mjs`),
  },
  {
    // исключения проверки server-only ещё нужны: файл есть и не начинается с server-only (веха CA, решение 0311)
    name: 'server-only',
    run: () => staleServerOnlyExceptions(readText).map((path) => `${path}: исключение server-only больше не нужно, снимите его в scripts/checks/server-only.mjs`),
  },
  {
    // перечень таблиц-исключений проверки журнала аудита не держит лишнего (план UX7, решение 1)
    name: 'audit-required',
    run: () => staleAuditExemptTables(auditExemptUsed).map((key) => `${key}: исключение больше не нужно, снимите его в scripts/checks/audit-required.mjs`),
  },
  {
    // человек на пути запроса получает системную транзакцию только через исключение с причиной (план HDC2, 2.1)
    name: 'system-on-request',
    run: () => systemOnRequestViolations(systemCalls, JSON.parse(readFileSync(resolve(root, 'scripts/checks/system-on-request-allowed.json'), 'utf8'))),
  },
  {
    // прямых сравнений роли не прибавилось: права проверяются по имени разрешения (план HDC2, 1.3)
    name: 'role-compare',
    run: () => roleCompareViolations(roleCompares, JSON.parse(readFileSync(resolve(root, 'scripts/checks/role-compare-allowed.json'), 'utf8'))),
  },
  {
    // исключения проверки администратора ещё нужны: список только сокращается (план HDC2, 0.3)
    name: 'admin-guard',
    run: () => staleAdminGuardAllowances(readText).map((path) => `${path}: исключение больше не нужно, снимите его в scripts/checks/admin-guard.mjs`),
  },
  {
    // белый список правил оформления только сокращается (план HDK1, Д13)
    name: 'ui-rules',
    run: () => uiChecked.stale,
  },
  {
    // файлы Теза и логотипа в public/brand побайтно совпадают с docs/brand (план HDK1, Д13; CLAUDE.md)
    name: 'brand-files',
    run: () => brandFileDrift(resolve(root, 'public/brand'), resolve(root, 'docs/brand')),
  },
  {
    // контраст пар "текст, фон" в обеих темах
    name: 'contrast',
    run: () => {
      const pairs = JSON.parse(readFileSync(resolve(root, 'scripts/checks/contrast-pairs.json'), 'utf8'));
      const failed = checkContrast(tokensCss, pairs);
      if (failed.length === 0) console.log('Контраст: все пары не ниже порога в обеих темах (текст 4,5:1, нетекстовые пары 3:1)');
      return failed.map((f) => `${f.pair}, тема ${f.theme}: ${f.ratio}:1, ниже порога пары (текст 4,5:1, нетекстовая 3:1)`);
    },
  },
  {
    // файлы шрифта для веба собраны из шрифта пакета бренда
    name: 'fonts',
    run: async () => (await fontsOutOfDate()).map((name) => `${name}: выполните pnpm fonts:build`),
  },
  {
    // загрузчик виджета собран из исходника, текстов и токенов (план M6, решение 9)
    name: 'widget',
    run: () => widgetOutOfDate(),
  },
  {
    // индекс решений собран из каталога docs/decisions (план HO1, В3)
    name: 'decisions-index',
    run: () => decisionsIndexOutOfDate(),
  },
  {
    // файлы сообщений: полнота, ICU, запрещённые слова, новая запись узбекской латиницы
    name: 'messages',
    run: () => {
      const dir = resolve(root, 'messages');
      const sources = Object.fromEntries(
        readdirSync(dir)
          .filter((name) => name.endsWith('.json'))
          .map((name) => [name.replace('.json', ''), JSON.parse(readFileSync(resolve(dir, name), 'utf8'))]),
      );
      const problems = [...checkCompleteness(sources), ...checkIcu(sources), ...checkWords(sources), ...checkTerms(sources), ...checkReform(sources), ...checkButtons(sources), ...checkButtons(sources, AI_BUTTONS)];
      if (problems.length === 0) {
        const count = Object.keys(sources).length;
        const word = { one: 'язык', few: 'языка', many: 'языков', other: 'языка' }[new Intl.PluralRules('ru').select(count)];
        console.log(`Переводы: ${count} ${word}, недостающих ключей нет`);
      }
      return problems.map((p) => `messages/${p.locale}.json ${p.key} ${p.problem}`);
    },
  },
  {
    // цвета и размеры писем совпадают с токенами портала (решение 4 вехи M4)
    name: 'mail-tokens',
    run: () =>
      mailTokensDrift(readFileSync(resolve(root, 'src/ui/tokens.css'), 'utf8'), readFileSync(resolve(root, 'src/modules/hdn/mail/mail-tokens.json'), 'utf8')),
  },
  {
    // каждая переменная схемы src/env.ts описана в .env.example
    name: 'env-example',
    run: async () => (await missingInEnvExample()).map((name) => `в .env.example нет переменной ${name}`),
  },
  {
    // каждая переменная src/env.ts и .env.example названа в памятке запуска (план подготовки M9, задача 8)
    name: 'env-launch',
    run: async () => (await envVarsMissingInLaunch()).map((name) => `в docs/runbooks/launch.md не названа переменная ${name}`),
  },
  {
    // инструкции docs/guides называют только то, что есть в интерфейсе (план подготовки M9, задача 7)
    name: 'guides',
    run: () => guidesCheck(),
  },
  {
    // перечень требований раздела 7 полон, ссылки живые (план M9, задача 1, решение 21)
    name: 'fr-coverage',
    run: () => frCoverageCheck(),
  },
  {
    // перечни внешних узлов и событий безопасности docs/security/policies.md сходятся с исходниками (план M9, задача 6)
    name: 'security-docs',
    run: () => securityDocsCheck(),
  },
  {
    // каждый сигнал ops.watch описан в разделе 6 памятки дежурного (план подготовки M9, задача 3)
    name: 'alerts-runbook',
    run: () => alertsRunbookCheck(),
  },
  {
    // каждая страница и каждый обработчик src/app есть в обходе политики содержимого (план подготовки M9, задача 2)
    name: 'csp-pages',
    run: () => cspPagesGaps(),
  },
  {
    // docs/versions.md совпадает с package.json и установленными пакетами
    name: 'versions',
    run: () => {
      try {
        execFileSync(process.execPath, ['scripts/versions.mjs', '--check'], { cwd: root, stdio: 'pipe' });
        return [];
      } catch (error) {
        return [String(error.stderr ?? error.message).trim()];
      }
    },
  },
];

/** @type {string[]} */
const extra = [];
for (const check of extraChecks) for (const message of await check.run()) extra.push(`${check.name}: ${message}`);

for (const v of violations) console.log(`${v.path}:${v.line} ${v.rule}`);
for (const message of extra) console.log(message);

const total = violations.length + extra.length;
if (total > 0) {
  console.error(`Проверки правил ТЗ: нарушений ${total}`);
  process.exit(1);
}
console.log('Проверки правил ТЗ: нарушений нет');

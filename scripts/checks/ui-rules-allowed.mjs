// Белый список правил оформления (план HDK1, Д13 и Д1): старые нарушения правил таблиц стилей, загрузчиков и
// заголовков h1-h3 с размером text-lg,
// найденные замером по всему репозиторию при включении правил. Счёт идёт по файлу и правилу, а не по строке:
// номера строк сдвигаются при любой правке. Новое нарушение сверх числа показывает все строки правила в файле.
// Нарушений стало меньше: запись устарела, pnpm check просит уменьшить число (список только сокращается).

/** @typedef {Record<string, Record<string, number>>} UiAllowed */

/** До HDK1 Д13: нарушения вне модуля hdk, которые были в репозитории до включения правил. */
/** @type {UiAllowed} */
export const UI_ALLOWED_BEFORE_D13 = {
  // Живой логотип: геометрия знака и слова, циклы анимации 240 с и задержки, слои частей логотипа (до HDK1 Д13).
  'src/ui/brand/live-logo.css': { 'css-physical': 8, 'css-z-index': 3, 'css-duration': 7, 'css-px': 2 },
  // Редактор документов: рамки фокуса 2px, полоса цитаты 4px, подчёркивание ссылки, точка перелома 600px (до HDK1 Д13).
  'src/ui/doc/editor/editor.css': { 'css-px': 10 },
  // Загрузчик виджета: отступ превью ответа padding:12px 4px 12px 16px вместо padding-block и padding-inline (до HDK1 Д13).
  'src/widget/loader.js': { 'css-physical': 1 },
  // Заголовки h1-h3 с размером text-lg мимо SectionTitle и PageTitle (план HDK1, Д1): старые места вне модуля hdk.
  'src/app/[locale]/(agent)/agent/account/page.tsx': { 'heading-size': 4 },
  'src/app/[locale]/(agent)/agent/announcements/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/candidates/[id]/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/ideas/[number]/StaffComments.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/ideas/[number]/page.tsx': { 'heading-size': 5 },
  'src/app/[locale]/(agent)/agent/ideas/cycles/page.tsx': { 'heading-size': 2 },
  'src/app/[locale]/(agent)/agent/problems/[number]/broadcast/[id]/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/problems/[number]/page.tsx': { 'heading-size': 2 },
  'src/app/[locale]/(agent)/agent/settings/agents/[id]/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/ai/page.tsx': { 'heading-size': 2 },
  'src/app/[locale]/(agent)/agent/settings/knowledge/page.tsx': { 'heading-size': 4 },
  'src/app/[locale]/(agent)/agent/settings/mail/BlockedSenders.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/OncallForm.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/mail/SupportAddresses.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/rules/BuiltinRules.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/rules/[ruleId]/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/search/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(agent)/agent/settings/webhooks/[endpointId]/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(auth)/staff/login/StaffLoginForm.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(dev)/dev/editor/page.tsx': { 'heading-size': 2 },
  'src/app/[locale]/(portal)/ideas/[number]/IdeaComments.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/ideas/cycles/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/org/page.tsx': { 'heading-size': 5 },
  'src/app/[locale]/(portal)/problems/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/ChannelsSection.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/EmailSection.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/WhatsAppSection.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(portal)/settings/page.tsx': { 'heading-size': 1 },
  'src/app/[locale]/(public)/legal/privacy/page.tsx': { 'heading-size': 1 },
  'src/app/global-error.tsx': { 'heading-size': 1 },
  'src/ui/site-chat/SiteChat.tsx': { 'heading-size': 1 },
  'src/ui/ticket/RateFields.tsx': { 'heading-size': 1 },
};

/** hdk: исправить в HDK1 Е. Нарушения внутри модуля hdk (src/modules/hdk, src/ui/kb, src/ui/reader, src/ui/widget,
 * src/app/**\/kb, src/app/**\/help). */
/** @type {UiAllowed} */
export const UI_ALLOWED_HDK_E = {
  // Замер при включении правил (план HDK1, Д13): в файлах модуля hdk нарушений новых правил нет.
};

/**
 * @template {{ path: string; line: number; rule: string }} V
 * @param {V[]} violations
 * @param {UiAllowed} [allowed]
 * @returns {{ kept: V[]; stale: string[] }}
 */
export function applyUiAllowed(violations, allowed = { ...UI_ALLOWED_BEFORE_D13, ...UI_ALLOWED_HDK_E }) {
  /** @type {Map<string, V[]>} */
  const groups = new Map();
  for (const v of violations) {
    if (!Object.hasOwn(allowed, v.path) || !Object.hasOwn(allowed[v.path], v.rule)) continue;
    const key = `${v.path}\n${v.rule}`;
    groups.set(key, [...(groups.get(key) ?? []), v]);
  }
  /** @type {Set<V>} */
  const dropped = new Set();
  /** @type {Map<V, V>} */
  const replaced = new Map();
  for (const list of groups.values()) {
    const limit = allowed[list[0].path][list[0].rule];
    if (list.length <= limit) for (const v of list) dropped.add(v);
    else
      for (const v of list)
        replaced.set(v, { ...v, rule: `${v.rule} (белый список scripts/checks/ui-rules-allowed.mjs: разрешено ${limit}, найдено ${list.length})` });
  }
  const kept = violations.filter((v) => !dropped.has(v)).map((v) => replaced.get(v) ?? v);
  /** @type {string[]} */
  const stale = [];
  for (const [path, rules] of Object.entries(allowed))
    for (const [rule, limit] of Object.entries(rules)) {
      const count = groups.get(`${path}\n${rule}`)?.length ?? 0;
      if (count < limit) stale.push(`${path} ${rule}: разрешено ${limit}, найдено ${count}, уменьшите число в scripts/checks/ui-rules-allowed.mjs`);
    }
  return { kept, stale };
}

import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test, vi } from "vitest";

// Разделы с левой колонкой U1-5 (план U1, решения 1, 8, 9; решение 0305): состав колонок базы знаний, настроек и
// показателей по ролям и уровням, отметка текущего подраздела, вкладки раздела AI, поиск по разделам настроек и
// тихий вид пустых чисел показателей.
vi.mock("@/i18n/navigation", () => ({
  Link: ({ href, ...props }: ComponentProps<"a"> & { href: string }) => (
    <a href={href} {...props} />
  ),
}));

const { kbNavFor, kbNavGroupOf } = await import("@/app/[locale]/(agent)/agent/kb/sections");
const { settingsGroupsFor, searchSettings, SETTINGS_GROUPS } =
  await import("@/ui/shell/agent/settings-groups");
const { metricsNavFor, periodCarry, METRICS_SECTIONS } =
  await import("@/app/[locale]/(agent)/agent/metrics/sections");
const { aiTabOf, AI_TABS } =
  await import("@/app/[locale]/(agent)/agent/settings/ai/tabs");
const { Stat } =
  await import("@/app/[locale]/(agent)/agent/metrics/_view/parts");
const { SettingsLayout } = await import("@/ui/components/SettingsLayout");
const { ListPage } = await import("@/ui/components/ListPage");

const html = (node: React.ReactNode) => renderToStaticMarkup(<>{node}</>);
const keys = (groups: { key: string; items: { key: string }[] }[]) =>
  groups.map(
    (group) => `${group.key}: ${group.items.map((item) => item.key).join(" ")}`,
  );

// --- База знаний ---

test("меню базы знаний: не больше пяти пунктов, вкладки по уровню в пространствах (план HDK3, А1)", () => {
  // Читатель: чтение и свои задачи, без материалов, отчётов и управления.
  for (const level of [0, 1])
    expect(keys(kbNavFor(level))).toEqual(["base: read articles", "tasks: tasks"]);
  // Автор: что требует внимания, пробелы, переводы, материалы и показатели.
  expect(keys(kbNavFor(2))).toEqual([
    "base: read articles",
    "tasks: tasks attention gaps translations",
    "materials: templates blocks media glossary",
    "reports: report",
    "settings: links",
  ]);
  // Рецензент разбирает отзывы клиентов, управляющий настраивает пространства и импорт.
  expect(keys(kbNavFor(3))[1]).toBe("tasks: tasks attention gaps translations comments");
  expect(keys(kbNavFor(5))).toEqual([
    "base: read articles",
    "tasks: tasks attention gaps translations comments",
    "materials: templates blocks media glossary",
    "reports: report",
    "settings: spaces imports tags links",
  ]);
  // Прежние адреса справки открыты только администратору портала (план HDK3, Ж2).
  expect(keys(kbNavFor(5, true)).at(-1)).toBe("settings: spaces imports tags redirects links");
  // Пункт ведёт на первую открытую вкладку, страница знает свой пункт.
  expect(kbNavFor(5).map((group) => group.href)).toEqual(["/agent/kb/read", "/agent/kb/tasks", "/agent/kb/templates", "/agent/kb/report", "/agent/kb/spaces"]);
  expect(kbNavFor(2).at(-1)?.href).toBe("/agent/kb/links");
  expect(kbNavGroupOf("glossary")).toBe("materials");
});

// --- Настройки ---

test('колонка настроек: пять групп у администратора, у care только "Каналы"', () => {
  expect(SETTINGS_GROUPS.map((group) => group.key)).toEqual([
    "team",
    "tickets",
    "channels",
    "ai",
    "portal",
  ]);
  expect(keys(settingsGroupsFor("admin"))).toEqual([
    "team: staff hrm audit",
    "tickets: sla tags templates macros rules modules",
    "channels: channels mail servers webhooks",
    "ai: ai agents search knowledge",
    "portal: functions system",
  ]);
  // Все 19 разделов на месте (Verifix с плана INT1-6, модули продукта с плана HDR2, функции и состояние с HDC2), ни один не потерян и не повторён.
  const all = settingsGroupsFor("admin").flatMap((group) =>
    group.items.map((item) => item.key),
  );
  expect(new Set(all).size).toBe(19);
  expect(keys(settingsGroupsFor("care"))).toEqual(["channels: channels"]);
  expect(settingsGroupsFor("agent_l1")).toEqual([]);
});

test("SettingsLayout: группы с заголовками и отметка открытого раздела", () => {
  const out = html(
    <SettingsLayout
      label="Разделы настроек"
      menuLabel="Раздел: Теги"
      current="tags"
      groups={[
        {
          key: "team",
          title: "Команда",
          items: [
            {
              key: "staff",
              href: "/agent/settings/staff",
              label: "Сотрудники",
            },
          ],
        },
        {
          key: "tickets",
          title: "Обращения",
          items: [{ key: "tags", href: "/agent/settings/tags", label: "Теги" }],
        },
      ]}
    >
      <p>форма</p>
    </SettingsLayout>,
  );
  expect(out).toContain(">Команда<");
  expect(out).toContain(">Обращения<");
  expect(out).toMatch(/href="\/agent\/settings\/tags"[^>]*aria-current="page"/);
  expect(out).not.toMatch(/href="\/agent\/settings\/staff"[^>]*aria-current/);
});

test("поиск по разделам настроек: по названию и описанию, без учёта регистра, все слова", () => {
  const items = [
    {
      key: "mail",
      label: "Уведомления и почта",
      text: "Адреса поддержки, дежурные, спам.",
    },
    {
      key: "sla",
      label: "Сроки и рабочее время",
      text: "Сроки первого ответа и решения, график работы.",
    },
    { key: "search", label: "Поиск", text: "Синонимы и словарь узбекского." },
  ];
  expect(searchSettings(items, "почта").map((item) => item.key)).toEqual([
    "mail",
  ]);
  expect(searchSettings(items, "СРОКИ").map((item) => item.key)).toEqual([
    "sla",
  ]);
  expect(searchSettings(items, "сроки график").map((item) => item.key)).toEqual(
    ["sla"],
  );
  expect(searchSettings(items, "синонимы").map((item) => item.key)).toEqual([
    "search",
  ]);
  expect(searchSettings(items, "  ")).toEqual(items);
  expect(searchSettings(items, "нет такого")).toEqual([]);
});

test('вкладки раздела AI: вкладка из адреса, иначе по итогу сохранения, иначе "Основное"', () => {
  expect(AI_TABS).toEqual([
    "general",
    "free",
    "kbAnswer",
    "replyLimits",
    "candidates",
    "spikes",
    "topics",
    "models",
  ]);
  expect(aiTabOf("models", undefined)).toBe("models");
  expect(aiTabOf(undefined, "models_changed")).toBe("models");
  expect(aiTabOf(undefined, "kb_answer")).toBe("kbAnswer");
  expect(aiTabOf(undefined, "replyLimits")).toBe("replyLimits");
  expect(aiTabOf(undefined, "topics")).toBe("topics");
  expect(aiTabOf(undefined, "spikes")).toBe("spikes");
  expect(aiTabOf(undefined, "candidates")).toBe("candidates");
  expect(aiTabOf(undefined, "lifted")).toBe("general");
  expect(aiTabOf("нет", "нет")).toBe("general");
});

// --- Показатели ---

// План SQ1 (решение 0421): подразделы NPS, качество и клиенты; план INT1: динамика и сотрудники по праву.
test("колонка показателей: подразделы отдельными адресами, период переносится, пилот, клиенты и сотрудники по праву", () => {
  expect(METRICS_SECTIONS.map((section) => section.key)).toEqual([
    "overview",
    "trend",
    "lines",
    "staff",
    "channels",
    "ai",
    "knowledge",
    "nps",
    "quality",
    "clients",
    "pilot",
  ]);
  const [group] = metricsNavFor("period=7", true, true);
  expect(group!.items.map((item) => item.href)).toEqual([
    "/agent/metrics?period=7",
    "/agent/metrics/trend?period=7",
    "/agent/metrics/lines?period=7",
    "/agent/metrics/channels?period=7",
    "/agent/metrics/ai?period=7",
    "/agent/metrics/knowledge?period=7",
    "/agent/metrics/nps?period=7",
    "/agent/metrics/quality?period=7",
    "/agent/metrics/clients?period=7",
    "/agent/metrics/pilot?period=7",
  ]);
  expect(metricsNavFor("", false)[0]!.items.map((item) => item.key)).toEqual([
    "overview",
    "trend",
    "lines",
    "channels",
    "ai",
    "knowledge",
    "nps",
    "quality",
  ]);
  expect(metricsNavFor("", false)[0]!.items[0]!.href).toBe("/agent/metrics");
  // Показатели сотрудников только по праву (план INT1, решение 0431).
  expect(
    metricsNavFor("period=7", false, false, true)[0]!.items.map(
      (item) => item.href,
    ),
  ).toContain("/agent/metrics/staff?period=7");
});

test("период в ссылках колонки: только известные параметры с допустимыми значениями", () => {
  expect(periodCarry({ period: "7" })).toBe("period=7");
  expect(
    periodCarry({
      period: "custom",
      from: "2026-01-01",
      to: "2026-01-07",
      noProblems: "on",
    }),
  ).toBe("period=custom&from=2026-01-01&to=2026-01-07&noProblems=on");
  expect(periodCarry({ period: "7", orgPages: "3", done: "reviewed" })).toBe(
    "period=7",
  );
  expect(periodCarry({ period: "<script>", from: "2026-13-45x" })).toBe("");
  expect(periodCarry({ period: ["30", "7"] })).toBe("period=30");
});

test('число показателя: "нет данных" и ноль минут обычным текстом, остальное крупно', () => {
  const big = html(
    <dl>
      <Stat id="created" label="Создано" value="12" />
    </dl>,
  );
  expect(big).toContain("text-figure");
  const quiet = html(
    <dl>
      <Stat
        id="first-response-time"
        label="Первый ответ"
        value="нет данных"
        quiet
      />
    </dl>,
  );
  expect(quiet).not.toContain("text-figure");
  expect(quiet).toContain("data-quiet");
  expect(quiet).toContain("нет данных");
});

// --- Шаблон списка в разделе с колонкой ---

test("ListPage с колонкой раздела: путь и заголовок над колонкой, вкладки и список справа от неё", () => {
  const out = html(
    <ListPage
      title="База знаний"
      sectionNav={{
        label: "Разделы базы знаний",
        menuLabel: "Раздел: Все статьи",
        current: "articles",
        groups: [
          {
            key: "work",
            title: "Работа",
            items: [
              { key: "articles", href: "/agent/kb", label: "Все статьи" },
            ],
          },
        ],
      }}
      tabs={<nav aria-label="Статьи и решения">вкладки</nav>}
    >
      <table data-testid="kb-list" />
    </ListPage>,
  );
  expect(out.indexOf("<h1")).toBeLessThan(out.indexOf("Разделы базы знаний"));
  expect(out.indexOf("Разделы базы знаний")).toBeLessThan(
    out.indexOf("вкладки"),
  );
  expect(out).toMatch(/href="\/agent\/kb"[^>]*aria-current="page"/);
  expect(out).toContain('data-testid="kb-list"');
});

test("настройки: совпадение в начале названия выше упоминания в описании, доступные разделы заданы вызывающим кодом", () => {
  const items = [
    { label: "Сотрудники", text: "Роли и почта" },
    { label: "Почта", text: "Адреса поддержки SMTP" },
  ];
  expect(searchSettings(items, "почта")).toEqual([items[1], items[0]]);
  expect(searchSettings(items, "а".repeat(100))).toEqual([]);
  expect(searchSettings(items, "smtp адреса")).toEqual([items[1]]);
  expect(searchSettings(items.slice(0, 1), "SMTP")).toEqual([]);
});

import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';

// Пакет передачи разработки (решение 0576): материалы на месте, правила в CONTRIBUTING.md не расходятся с ТЗ.

test('материалы пакета на месте, ТЗ версии 1.4 и запись о ней в истории версий', () => {
  for (const f of [
    'CLAUDE.md',
    'AGENTS.md',
    'CONTRIBUTING.md',
    '.github/CODEOWNERS',
    '.github/pull_request_template.md',
    'docs/TZ.md',
    'docs/TZ-1.4-changes.md',
    'docs/HANDOVER.md',
    'docs/HANDOFF.md',
    'docs/onboarding.md',
    'docs/architecture.md',
    'docs/backlog.md',
    'docs/ops/access.md',
    'docs/ops/ci-github.md',
    'docs/decisions/README.md',
    'docs/questions.md',
    'docs/CHANGELOG.md',
    'docs/brand/BRAND-GUIDE.md',
    'docs/design/smartup-tokens.scss',
    'docs/design/smartup-breakpoints.scss',
    'docs/brand/logo/smartup-logo-light-bg.png',
    'docs/brand/logo/smartup-logo-dark-bg.png',
    'docs/brand/tez/tez-icon.svg',
    'docs/brand/tez/tez-icon-on-dark.svg',
    'docs/brand/tez/tez-main.svg',
    'docs/brand/tez/tez-main-on-dark.svg',
    'docs/brand/fonts/Montserrat/OFL.txt',
  ])
    expect(existsSync(f), f).toBe(true);
  expect(readFileSync('docs/TZ.md', 'utf8')).toMatch(/^\*\*Версия:\*\* 1\.4$/m);
  expect(readFileSync('docs/CHANGELOG.md', 'utf8')).toMatch(/^## 1\.4 \(/m);
});

/** Пункты раздела: строки "- ..." от заголовка до следующего заголовка, без обратных кавычек. */
function bullets(text: string, heading: RegExp): string[] {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => heading.test(line));
  if (start < 0) return [];
  const out: string[] = [];
  for (const line of lines.slice(start + 1)) {
    if (line.startsWith('#')) break;
    if (line.startsWith('- ')) out.push(line.replaceAll('`', '').trim());
  }
  return out;
}

test('запреты и обязательные правила CONTRIBUTING.md совпадают с разделом 16.1 ТЗ слово в слово', () => {
  const fence = '`'.repeat(3);
  const block = new RegExp(fence + 'markdown\\n(# Smartup Hub - правила работы с кодом[\\s\\S]*?)' + fence).exec(
    readFileSync('docs/TZ.md', 'utf8'),
  )?.[1];
  expect(block, 'блок правил в разделе 16.1 ТЗ').toBeTruthy();
  const rules = readFileSync('CONTRIBUTING.md', 'utf8');
  const forbidden = bullets(block ?? '', /^## Нельзя без отдельного согласования/);
  const always = bullets(block ?? '', /^## Всегда/);
  expect(forbidden.length).toBeGreaterThanOrEqual(17);
  expect(always.length).toBeGreaterThanOrEqual(7);
  expect(bullets(rules, /^## 4\. Нельзя без отдельного согласования/)).toEqual(forbidden);
  expect(bullets(rules, /^## 5\. Всегда/)).toEqual(always);
});

test('CLAUDE.md и AGENTS.md подключают общие правила, а не держат свою копию', () => {
  expect(readFileSync('CLAUDE.md', 'utf8')).toContain('@CONTRIBUTING.md');
  expect(readFileSync('AGENTS.md', 'utf8')).toContain('CONTRIBUTING.md');
  expect(readFileSync('CLAUDE.md', 'utf8')).not.toMatch(/graphify/i);
});

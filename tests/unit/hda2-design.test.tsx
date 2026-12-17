import { readFileSync } from 'node:fs';
import type { ComponentProps, ReactNode } from 'react';
import { NextIntlClientProvider } from 'next-intl';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import { AI_BUTTONS, checkButtons } from '../../scripts/checks/messages.mjs';

// HDA2, часть К "Дизайн" (docs/archive/plans/HDA2.md; решение 0568): листание, таблицы, тоны, доли, номер решения, круг Теза,
// уровни заголовков правой колонки, тексты по 8.13 и предупреждение выключения.

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, ...props }: ComponentProps<'a'> & { href: string }) => <a href={href} {...props} />,
}));

const { SolutionRef } = await import('@/ui/components/SolutionRef');
const { TezCircle } = await import('@/ui/components/TezCircle');
const { TezMark } = await import('@/ui/brand/TezMark');
const { CODE_CHANGE_TONE } = await import('@/app/[locale]/(agent)/agent/code-knowledge/status-tone');
const { shareText } = await import('@/app/[locale]/(agent)/agent/metrics/_view/parts');

const read = (file: string) => readFileSync(file, 'utf8');
const AGENT = 'src/app/[locale]/(agent)/agent';
const messages = Object.fromEntries(['ru', 'en', 'uz'].map((locale) => [locale, JSON.parse(read(`messages/${locale}.json`))]));
const ru = messages.ru;
const html = (node: ReactNode, locale = 'ru') =>
  renderToStaticMarkup(
    <NextIntlClientProvider locale={locale} messages={messages[locale]}>
      {node}
    </NextIntlClientProvider>,
  );

test('Д1: пять экранов модуля листаются общим Pagination в режиме курсора, без самописных ссылок', () => {
  for (const file of ['ai-review/page.tsx', 'candidates/page.tsx', 'code-knowledge/page.tsx', 'digests/page.tsx', 'settings/agents/[id]/page.tsx']) {
    const src = read(`${AGENT}/${file}`);
    expect(src, file).toMatch(/<Pagination\b[\s\S]*?nextHref/);
    expect(src, file).not.toMatch(/data-testid="(?:ai-review-more|candidates-next)"/);
  }
});

test('Д3: "новое" и "изменено" в карточке записи кода тем же синим тоном, что в списке', () => {
  expect(CODE_CHANGE_TONE).toBe('blue');
  for (const file of ['code-knowledge/page.tsx', 'code-knowledge/[key]/page.tsx']) {
    const src = read(`${AGENT}/${file}`);
    expect(src, file).toContain('tone={CODE_CHANGE_TONE}');
    expect(src, file).not.toMatch(/highlighted && <StatusLabel tone="(?:orange|blue)"/);
  }
});

test('Д4: доля в показателях одной записью, без склейки знака процента вручную', () => {
  const format = (value: number, options?: Intl.NumberFormatOptions) => new Intl.NumberFormat('ru', options).format(value);
  expect(shareText(format, 42.25, 'нет данных')).toBe('42,3%');
  expect(shareText(format, null, 'нет данных')).toBe('нет данных');
  const block = read(`${AGENT}/metrics/AiStaffBlock.tsx`);
  expect(block).not.toMatch(/\}%`/);
  expect(block).toContain('share(');
});

test('Д5: номер решения одной записью: ссылка на решение, номер и заголовок по-русски и по-английски', () => {
  const titled = html(<SolutionRef number={12} title="Остаток на складе не совпадает" />);
  expect(titled).toContain('href="/agent/solutions/12"');
  expect(titled).toContain('>№12. Остаток на складе не совпадает<');
  expect(html(<SolutionRef number={7} />)).toContain('>№7<');
  expect(html(<SolutionRef number={7} title="Stock" />, 'en')).toContain('>No. 7. Stock<');
  for (const file of ['ai-review/page.tsx', 'tickets/[number]/AiTrace.tsx', 'tickets/[number]/AiBlock.tsx', 'tickets/[number]/TriageStrip.tsx', 'tickets/[number]/FreeAnswerBlock.tsx']) {
    const src = read(`${AGENT}/${file}`);
    expect(src, file).toContain('<SolutionRef');
    expect(src, file).not.toMatch(/#\{[\w.]*[Nn]umber\}|`#\$\{/);
  }
});

test('Д6: круг Теза токенами трёх размеров, знак внутри без собственного поля', () => {
  const sizes = { sm: 'size-tez-badge-sm', md: 'size-tez-badge', lg: 'size-tez-badge-lg' } as const;
  for (const [size, token] of Object.entries(sizes)) {
    const out = renderToStaticMarkup(
      <TezCircle size={size as keyof typeof sizes}>
        <TezMark size={24} inCircle />
      </TezCircle>,
    );
    expect(out).toMatch(new RegExp(`data-tez-circle=""[^>]*class="[^"]*rounded-chip bg-card[^"]*${token}`));
  }
  expect(renderToStaticMarkup(<TezCircle tone="selected">x</TezCircle>)).toContain('bg-selected');
  const tokens = read('src/ui/tokens.css');
  for (const name of ['--spacing-tez-badge-sm', '--spacing-tez-badge:', '--spacing-tez-badge-lg', '--spacing-tez-dot']) expect(tokens).toContain(name);
  for (const file of ['src/ui/components/TezTip.tsx', 'src/ui/kb/AnswerCard.tsx', 'src/ui/kb/TezThinking.tsx']) expect(read(file), file).toContain('<TezCircle');
});

test('Д7: подзаголовки в правой колонке обращения заголовками h4 единого вида, а не абзацами', () => {
  const ai = read(`${AGENT}/tickets/[number]/AiBlock.tsx`);
  expect(ai).not.toMatch(/<h4\b/);
  expect((ai.match(/<SideHeading\b/g) ?? []).length).toBeGreaterThanOrEqual(3);
  const free = read(`${AGENT}/tickets/[number]/FreeAnswerBlock.tsx`);
  expect(free).not.toMatch(/<h3\b/);
  expect(free).toContain('<SideHeading');
  const code = read(`${AGENT}/tickets/[number]/CodeKnowledgeBlock.tsx`);
  expect(code).not.toMatch(/<p className="font-medium">\{t\('(?:conditions|whatToCheck)'\)\}<\/p>/);
  expect(code).toContain('<SideHeading');
});

test('Д8: "Составить сводку", кнопки AI до двух слов, одно имя Тез в блоке AI обращения', () => {
  expect(ru.agent.ticket.chatSummary.button).toBe('Составить сводку');
  expect(checkButtons(messages, AI_BUTTONS)).toEqual([]);
  expect(checkButtons({ ru: { agent: { aiReview: { save: 'Сохранить итог разбора' } } } }, AI_BUTTONS)).toEqual([
    { locale: 'ru', key: 'agent.aiReview.save', problem: 'button-words:3' },
  ]);
  const block = JSON.stringify([ru.agent.ticket.ai, ru.agent.ticket.aiReasons, ru.agent.ticket.freeAnswer, ru.agent.ticket.chatSummary]);
  expect(block).not.toMatch(/[Пп]омощник/);
});

test('Д10: предупреждение о выключении объявляется и связано с флажком', () => {
  const src = read(`${AGENT}/settings/ai/AiEnabledToggle.tsx`);
  expect(src).toContain('role="alert"');
  expect(src).toMatch(/aria-describedby=\{disabling \? /);
});

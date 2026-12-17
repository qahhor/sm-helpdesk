import { readFileSync } from 'node:fs';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';

// Остатки единообразия рабочего места (аудит удобства 06.12.2026, Р-11; план UX8, решение 8): номер статьи через ключ
// перевода, подтверждения одним способом (ConfirmDialog), пустые состояния через EmptyState в компактном виде.

vi.mock('next-intl', () => ({ useTranslations: () => (key: string) => key }));

const { EmptyState } = await import('@/ui/components/EmptyState');
const { ConfirmDialog } = await import('@/ui/components/ConfirmDialog');

const read = (path: string) => readFileSync(path, 'utf8');
const agent = 'src/app/[locale]/(agent)/agent';

test('знак номера статьи не вписан в код: ключ agent.kb.number с параметром во всех языках', () => {
  for (const page of ['kb/tasks/page.tsx', 'kb/translations/page.tsx', 'kb/review/[number]/page.tsx']) {
    const source = read(`${agent}/${page}`);
    expect(source, page).not.toContain('№');
    expect(source, page).toMatch(/t\('kb\.number', \{ number: [\w.]+ \}\)/);
  }
  for (const locale of ['ru', 'en', 'uz']) {
    const messages = JSON.parse(read(`messages/${locale}.json`)) as { agent: { kb: { number: string } } };
    expect(messages.agent.kb.number, locale).toContain('{number}');
  }
});

test('подтверждения одним способом: без window.confirm, без карточки по параметру адреса и без своего окна', () => {
  const lock = read(`${agent}/solutions/[number]/workspace/panels/LockBanner.tsx`);
  expect(lock).not.toContain('window.confirm');
  expect(lock).toContain('<ConfirmDialog');
  const server = read(`${agent}/settings/servers/[code]/page.tsx`);
  expect(server).not.toMatch(/query\.confirm|confirm=disable/);
  expect(server).toContain('<ConfirmDialog');
  const retry = read(`${agent}/settings/mail/queue/RetryForm.tsx`);
  expect(retry).toContain('<ConfirmDialog');
  expect(retry).not.toMatch(/from '@\/ui\/components\/dialog'/);
});

test('ConfirmDialog: своя форма по идентификатору (флажки таблицы ссылаются на неё) и без кнопки подтверждения, когда нечего подтверждать', () => {
  const labels = { open: 'Отправить снова', title: 'Отправить снова 2 письма?', text: 'Письма уйдут сразу.', confirm: 'Да, отправить', cancel: 'Отмена', close: 'Закрыть' };
  const out = renderToStaticMarkup(<ConfirmDialog action="/x" fields={{}} formId="retry-form" labels={labels} />);
  expect(out).toContain('id="retry-form"');
  expect(out).toContain('Да, отправить');
  const none = renderToStaticMarkup(<ConfirmDialog action="/x" fields={{}} formId="retry-form" canConfirm={false} labels={labels} />);
  expect(none).not.toContain('Да, отправить');
});

test('EmptyState компактный: без заголовка и отступов пустого экрана, текст приглушённый', () => {
  const out = renderToStaticMarkup(<EmptyState size="compact" text="Комментариев нет." />);
  expect(out).toContain('data-empty="empty"');
  expect(out).toContain('data-size="compact"');
  expect(out).not.toMatch(/<h[1-3]/);
  expect(out).not.toContain('py-8');
  expect(out).toContain('Комментариев нет.');
  expect(out).toContain('text-secondary-foreground');
  // Обычный вид прежний: заголовок и текст по центру.
  const full = renderToStaticMarkup(<EmptyState title="Обращений нет" text="Новые появятся здесь." />);
  expect(full).toMatch(/<h2/);
  expect(full).toContain('py-8');
});

test('пустые состояния списков рабочего места через EmptyState, а не простым абзацем', () => {
  const pages: [string, string][] = [
    // HDA2, У6: пустой список неразобранных пишет "Всё разобрано".
    ['ai-review/page.tsx', "scope === 'open' && !before ? r('emptyOpen') : r('empty')"],
    ['kb/comments/page.tsx', "k('empty')"],
    ['kb/gaps/page.tsx', "g('empty')"],
    ['kb/imports/page.tsx', "t('empty')"],
    ['kb/translations/page.tsx', 'k(`empty.${kind}`)'],
    ['problems/[number]/page.tsx', "s('signatures.none')"],
    ['tickets/new/page.tsx', "t('newTicket.noMembers')"],
  ];
  for (const [page, call] of pages) {
    const source = read(`${agent}/${page}`);
    expect(source, page).toContain('EmptyState');
    expect(source, page).toContain(`<EmptyState size="compact" text={${call}}`);
    expect(source, page).not.toMatch(new RegExp(`<p className="[^"]*">\\{${call.replace(/[.*+?^${}()|[\]\\`]/g, '\\$&')}\\}</p>`));
  }
});

// Журнал аудита: пустой результат отбора с заголовком и кнопкой сброса (план HDC1, шаг 6; разбор hdc И4).
test('пустой результат журнала аудита: EmptyState kind="no-results" со сбросом отборов', () => {
  const source = read(`${agent}/settings/audit/page.tsx`);
  expect(source).toContain('kind="no-results"');
  expect(source).toContain("reset={{ href: '/agent/settings/audit', label: ta('reset') }}");
  expect(source).not.toMatch(/<p className="[^"]*">\{ta\('empty'\)\}<\/p>/);
});

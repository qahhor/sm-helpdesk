import { renderToStaticMarkup } from 'react-dom/server';
import { expect, test, vi } from 'vitest';
import ru from '../../messages/ru.json';

// Решение 0244, U-I2: панель "Ссылки" под редактором опрашивает итоги сама и не обновляет страницу: router.refresh()
// после автосохранения пересоздавал редактор под курсором автора. Роутер панели не нужен вовсе.

vi.mock('next/navigation', () => ({
  useRouter: () => {
    throw new Error('панель ссылок не должна обновлять страницу');
  },
}));
vi.mock('@/app/[locale]/(agent)/agent/solutions/[number]/actions/links', () => ({
  requestLinkCheckAction: async () => ({ ok: true }),
  linkReportAction: async () => ({ ok: true, rows: [] }),
}));

const { LinkCheckPanel } = await import('@/app/[locale]/(agent)/agent/solutions/[number]/LinkCheckPanel');
const t = ru.agent.kb.links;
const labels = { ...t.panel, states: t.states, articleLink: t.articleLink, redirectTo: t.redirectTo, httpStatus: t.httpStatus };
const row = (over: Record<string, unknown> = {}) => ({ blockId: 'plink00001', url: 'https://docs.smartup.uz/a', kind: 'external' as const, state: 'broken' as const, httpStatus: 404, locationHost: null, failCount: 1, checkedOn: '2026-12-02T10:00:00.000Z', ...over });

test('U-I2: панель "Ссылки" без роутера: страница не обновляется, список и кнопка свои', () => {
  const html = renderToStaticMarkup(
    <LinkCheckPanel number={7} locale="ru" versionId="33333333-3333-4333-8333-333333333333" rows={[row(), row({ blockId: 'alnk000001', url: 'article:12', kind: 'internal', state: 'ok', httpStatus: null })]} canCheck labels={labels} />,
  );
  expect(html).toContain(t.panel.check);
  expect(html).toContain(t.states.broken);
  expect(html).toContain('код 404');
  expect(html).toContain('Ссылка на статью 12');
  // Адрес текстом, без перехода.
  expect(html).not.toContain('href=');
});

import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { createTranslator } from 'next-intl';
import en from '../../messages/en.json';
import ru from '../../messages/ru.json';
import uz from '../../messages/uz.json';

test.each([
  ['(agent)/agent/queues/page.tsx', 'agent.queues.title'],
  ['(agent)/agent/kb/new/page.tsx', 'agent.kb.list.new.title'],
  ['(agent)/agent/settings/sla/layout.tsx', 'agent.settings.sla.title'],
  ['(portal)/tickets/new/page.tsx', 'client.tickets.new.title'],
  ['(auth)/login/page.tsx', 'auth.login.title'],
])('%s sets a localized title from the corresponding heading', (path, key) => {
  const page = readFileSync(new URL(`../../src/app/[locale]/${path}`, import.meta.url), 'utf8');
  expect(page.includes(`export const generateMetadata = localizedTitle('${key}');`)).toBe(true);
});

test.each(['(agent)/agent/tickets/[number]', '(portal)/tickets/[number]'])(
  '%s has its own metadata entry point',
  (path) => {
    const page = readFileSync(new URL(`../../src/app/[locale]/${path}/page.tsx`, import.meta.url), 'utf8');
    expect(page.includes('export async function generateMetadata(')).toBe(true);
  },
);

test.each([
  ['en', en, 'Queues'],
  ['ru', ru, 'Очереди'],
  ['uz', uz, 'Navbatlar'],
] as const)('queue tab title uses the %s locale', async (locale, messages, heading) => {
  const { vi } = await import('vitest');
  vi.doMock('next-intl/server', () => ({ getTranslations: async () => createTranslator({ locale, messages }) }));
  vi.resetModules();
  try {
    const { localizedTitle } = await import('@/i18n/page-metadata');
    const makeTitle = localizedTitle('agent.queues.title');
    expect(await makeTitle()).toEqual({ title: `${heading} | Smartup Hub` });
  } finally {
    vi.doUnmock('next-intl/server');
  }
});

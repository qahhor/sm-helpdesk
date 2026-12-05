import { expect, test } from 'vitest';
import { assertionsFor, LIGHTHOUSE_RUNS, lighthouseConfig } from '../../scripts/lighthouse-assertions.mjs';

// Пороги Lighthouse после входа (план W10-ux, задача 7; решение 0197): ТЗ 8.9 и UX-C-16.

test('client set asserts performance 0.85, accessibility 0.95, LCP 2500, CLS 0.1, TBT 200 as errors with median', () => {
  expect(assertionsFor('client')).toEqual({
    'categories:performance': ['error', { minScore: 0.85, aggregationMethod: 'median' }],
    'categories:accessibility': ['error', { minScore: 0.95, aggregationMethod: 'median' }],
    'largest-contentful-paint': ['error', { maxNumericValue: 2500, aggregationMethod: 'median' }],
    'cumulative-layout-shift': ['error', { maxNumericValue: 0.1, aggregationMethod: 'median' }],
    'total-blocking-time': ['error', { maxNumericValue: 200, aggregationMethod: 'median' }],
  });
});

test('agent set keeps accessibility as error', () => {
  const agent = assertionsFor('agent');
  expect(agent['categories:accessibility']).toEqual(['error', { minScore: 0.95, aggregationMethod: 'median' }]);
  // Остальные пороги рабочего места только предупреждают (решение владельца 0188, пункт 4), числа те же.
  for (const key of ['categories:performance', 'largest-contentful-paint', 'cumulative-layout-shift', 'total-blocking-time'] as const) {
    expect(agent[key][0], key).toBe('warn');
    expect(agent[key][1], key).toEqual(assertionsFor('client')[key][1]);
  }
});

test('настройки замера: три замера, телефон по умолчанию у клиента, ноутбук у сотрудника, кука только заголовком', () => {
  const client = lighthouseConfig({ set: 'client', urls: ['http://localhost:3100/ru'], chromePath: '/bin/chrome', cookie: 'hub.session_token=abc' });
  expect(LIGHTHOUSE_RUNS).toBe(3);
  expect(client.ci.collect.numberOfRuns).toBe(3);
  expect(client.ci.collect.url).toEqual(['http://localhost:3100/ru']);
  expect(client.ci.collect.chromePath).toBe('/bin/chrome');
  expect(client.ci.collect.settings.preset).toBeUndefined();
  expect(client.ci.collect.settings.extraHeaders).toEqual({ Cookie: 'hub.session_token=abc' });
  // Хранилище перед каждым замером очищается: замер холодный.
  expect('disableStorageReset' in client.ci.collect.settings).toBe(false);
  expect('startServerCommand' in client.ci.collect).toBe(false);
  expect(client.ci.assert.assertions).toEqual(assertionsFor('client'));

  const agent = lighthouseConfig({ set: 'agent', urls: ['http://localhost:3100/ru/agent'], chromePath: '/bin/chrome', cookie: 'x=1' });
  expect(agent.ci.collect.settings.preset).toBe('desktop');
  expect(agent.ci.assert.assertions).toEqual(assertionsFor('agent'));

  const login = lighthouseConfig({ set: 'client', urls: ['http://localhost:3100/ru/login'], chromePath: '/bin/chrome' });
  expect(login.ci.collect.settings.extraHeaders).toBeUndefined();
});

// Публичная справка (веха KA, решение 5 плана; ТЗ 18.15): статья на телефоне не ниже 90, SEO не ниже 95, доступность
// как в 8.9, показатели Core Web Vitals в зелёной зоне; все пороги ошибки.
test('public set asserts performance 0.90, SEO 0.95, accessibility 0.95 and green Core Web Vitals as errors, on a phone', () => {
  expect(assertionsFor('public')).toEqual({
    'categories:performance': ['error', { minScore: 0.9, aggregationMethod: 'median' }],
    'categories:accessibility': ['error', { minScore: 0.95, aggregationMethod: 'median' }],
    'categories:seo': ['error', { minScore: 0.95, aggregationMethod: 'median' }],
    'largest-contentful-paint': ['error', { maxNumericValue: 2500, aggregationMethod: 'median' }],
    'cumulative-layout-shift': ['error', { maxNumericValue: 0.1, aggregationMethod: 'median' }],
    'total-blocking-time': ['error', { maxNumericValue: 200, aggregationMethod: 'median' }],
  });
  const config = lighthouseConfig({ set: 'public', urls: ['http://localhost:3100/ru/kb'], chromePath: '/bin/chrome' });
  expect(config.ci.collect.settings.onlyCategories).toEqual(['performance', 'accessibility', 'seo']);
  expect(config.ci.collect.settings.preset).toBeUndefined();
  expect(config.ci.collect.settings.extraHeaders).toBeUndefined();
  // Пороги кабинета не меняются.
  expect(assertionsFor('client')['categories:performance']).toEqual(['error', { minScore: 0.85, aggregationMethod: 'median' }]);
  expect(lighthouseConfig({ set: 'client', urls: [], chromePath: '' }).ci.collect.settings.onlyCategories).toEqual(['performance', 'accessibility']);
});

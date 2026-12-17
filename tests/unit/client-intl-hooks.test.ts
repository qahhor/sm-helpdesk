import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { expect, test } from 'vitest';

// В приложении нет NextIntlClientProvider: подписи и язык клиентским компонентам приходят свойствами со страницы
// сервера. Хук next-intl в клиентском компоненте падает при показе ("Не получилось открыть страницу"), как предложение
// вернуть правку редактора правила и макроса (HDW1, У3), найденное браузерным тестом 17.12.2026.

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return files(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

test('клиентские компоненты не берут хуки из next-intl', () => {
  const offenders = files('src').filter((path) => {
    const text = readFileSync(path, 'utf8');
    return /^['"]use client['"]/m.test(text) && /from ['"]next-intl['"]/.test(text);
  });
  expect(offenders).toEqual([]);
});

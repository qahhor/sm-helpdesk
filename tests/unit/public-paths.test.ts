import { expect, test } from 'vitest';
import { isPublicPath } from '@/security/public-paths';

test('страницы версий открыты на сайте, персональный список и кабинет читают сессию', () => {
  expect(isPublicPath('/ru/releases/5.13')).toBe(true);
  expect(isPublicPath('/ru/help/releases/5.13')).toBe(false);
});

// Открытая зона (группа маршрутов (public)): ответы не ставят кук, прокси сессию не трогает
// (ТЗ 18.10, правило 4 кеширования публичных страниц; итоговая проверка M1).

test('страницы политики относятся к открытой зоне, остальные нет', () => {
  for (const path of ['/ru/legal/privacy', '/uz/legal/privacy', '/en/legal', '/ru/legal/'])
    expect(isPublicPath(path), path).toBe(true);
  for (const path of ['/ru', '/ru/login', '/ru/settings', '/ru/legalese', '/legal/privacy', '/ru/x/legal/privacy'])
    expect(isPublicPath(path), path).toBe(false);
});

// Веха K3, задача Б1: открытая справка /{язык}/kb целиком в открытой зоне; кабинет (/help) и рабочее место нет.
test('kb pages are public, help and agent are not', () => {
  for (const path of ['/ru/kb', '/uz/kb/', '/en/kb/s/3-sklad', '/ru/kb/a/12-ostatki', '/ru/kb/a/12-ostatki/files/019ab8c0-0000-7000-8000-0000000000aa', '/ru/kb/old/page', '/ru/kb/search'])
    expect(isPublicPath(path), path).toBe(true);
  for (const path of ['/ru/help', '/ru/help/a/12-ostatki', '/ru/help/s/3-sklad', '/ru/agent', '/ru/agent/kb', '/ru/kbase', '/kb', '/ru/x/kb', '/ru/tickets/kb'])
    expect(isPublicPath(path), path).toBe(false);
});

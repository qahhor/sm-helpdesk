import { readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { QUEUE_LIST, QUEUE_NAV, queueLink } from '@/ui/agent/queue-nav-style';

// Веха U2, шаг U2-5л (docs/archive/plans/U2.md): колонка очередей по холсту "4 · Рабочее место", метка М1.

test('от 1024 px колонка 240 px на карточке, ниже строка чипов с прокруткой вбок', () => {
  expect(QUEUE_NAV.split(' ')).toEqual(expect.arrayContaining(['laptop:w-60', 'laptop:rounded-card', 'laptop:bg-card', 'laptop:shadow-hairline']));
  expect(QUEUE_NAV).not.toContain('flex-wrap');
  // Строка чипов прокручивается сама и держит скрытую подсказку (absolute) внутри: страница на 360 не шире окна.
  expect(QUEUE_LIST.split(' ')).toEqual(expect.arrayContaining(['relative', 'overflow-x-auto', 'laptop:overflow-visible']));
});

test('текущая очередь на подложке выбора и полужирная; чип ниже 1024 круглый', () => {
  const on = queueLink(true).split(' ');
  expect(on).toEqual(expect.arrayContaining(['bg-selected', 'text-selected-foreground', 'font-semibold', 'rounded-chip', 'laptop:rounded-control', 'laptop:min-h-10']));
  const off = queueLink(false).split(' ');
  expect(off).toEqual(expect.arrayContaining(['shadow-hairline', 'laptop:shadow-none', 'text-secondary-foreground']));
});

test('QueueNav берёт вид из общего модуля и подписывает колонку "Очереди" от 1024 px', () => {
  const src = readFileSync('src/app/[locale]/(agent)/agent/queues/QueueNav.tsx', 'utf8');
  expect(src).toContain('queueLink(key === queue)');
  expect(src).toContain('className={QUEUE_NAV}');
  expect(src).toMatch(/<SectionLabel[^>]*className="[^"]*\bmax-laptop:sr-only\b/);
});

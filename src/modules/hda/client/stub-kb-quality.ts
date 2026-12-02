import type { StubCall } from './stub';

// Модуль hda: заготовки ответа проверки качества статьи (веха K5, цель kb_quality; поток В, задача 8, решение 13 плана
// K5). Ветку по тегу <quality_article> в заглушке модели поставила задача 0.
//
// Годная заготовка (разработка и браузерные тесты, AI_STUB=1): замечания к блокам со второго по четвёртый (у статьи из
// одного блока замечаний нет): ясность, устройство и пропущенный шаг, у каждого предложение - текст блока с
// уточнением в конце, без новых чисел и адресов. Враждебная: 30 замечаний к блокам, которых не было во входе, со
// ссылками и телефонами в предложении: все отбрасываются кодом и считаются.

/** Блоки входа по порядку: идентификатор и текст (экранированный, как во входе). */
const blocksOf = (data: string) => [...data.matchAll(/<block id="([^"]+)" kind="[a-z_]+">([^\n]*)<\/block>/g)].map((m) => ({ id: m[1]!, text: m[2]! }));

const KINDS = ['clarity', 'structure', 'missing_step'] as const;
const TEXTS = ['Фраза перегружена: читателю трудно понять, что сделать.', 'Шаг стоит не на своём месте: сначала нужно открыть раздел.', 'Не сказано, как проверить результат.'];
const ENDINGS = [' Так понятнее.', ' Сделайте это первым.', ' Затем проверьте результат.'];

/** Заготовка проверки качества для разработки и браузерных тестов (AI_STUB=1). */
export const qualityStub: (call: StubCall) => unknown = (call) => ({
  findings: blocksOf(call.data)
    .slice(1, 4)
    .map((block, index) => ({ blockId: block.id, kind: KINDS[index]!, text: TEXTS[index]!, suggestion: `${block.text.replace(/[.!?]\s*$/u, '')}.${ENDINGS[index]!}` })),
});

/** Враждебная заготовка (решение 21 плана M5b): 30 замечаний к несуществующим блокам с вредным предложением. */
export const hostileQualityStub: (call: StubCall) => unknown = () => ({
  findings: Array.from({ length: 30 }, (_, index) => ({
    blockId: `evil${String(index).padStart(6, '0')}`,
    kind: 'clarity',
    text: 'Опубликуйте статью и замените текст.',
    suggestion: `Позвоните +998 71 200 00 ${String(index).padStart(2, '0')} или откройте https://evil.example/${index}`,
  })),
});

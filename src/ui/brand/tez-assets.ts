// Файлы Теза и логотипа из пакета бренда (docs/brand). Копии для веба лежат в public/brand.
// Правила взяты из гида бренда (docs/brand/BRAND-GUIDE.md) и раздела 8.13 ТЗ.
// Свои варианты не рисуются: Тез не перекрашивается, не зеркалится и не поворачивается.

export const TEZ_ASSETS = {
  icon: 'tez-icon.svg',
  iconOnDark: 'tez-icon-on-dark.svg',
  main: 'tez-main.svg',
  mainOnDark: 'tez-main-on-dark.svg',
} as const;

export type TezAsset = keyof typeof TEZ_ASSETS;

/**
 * Позы Теза под смысл (гид бренда, раздел 8.13 ТЗ). Одна поза на оба фона: в пакете бренда у позы один файл.
 * virazh: состояние "Внимание" (ждём ответа клиента, известная проблема по его модулю; план M5c, задача 4).
 * krylyaSlozheny: "Пустой экран" (ничего не найдено, статей пока нет; план KB1, решение 3).
 * vzmah: "Думает" (Тез готовит ответ, единственный цикл движения; план KB1, решение 2).
 */
export const TEZ_POSES = { virazh: 'pose-virazh.svg', krylyaSlozheny: 'pose-krylya-slozheny.svg', vzmah: 'pose-vzmah.svg' } as const;
export type TezPose = keyof typeof TEZ_POSES;

/**
 * Слои Теза для движения (план U2, шаг U2-1; решение владельца 12.12.2026): тело, два крыла и голова из прототипа Smartup Web
 * 11.11.2026, файлы в docs/brand/tez/layers без изменений. Собраны вместе и повёрнуты на курс 32°, они дают тот же Тез, что
 * основной файл; машут только крылья. Тело и голова свои для светлого и тёмного фона, крылья общие.
 */
export const TEZ_LAYERS = {
  body: 'tez-layer-body.svg',
  bodyOnDark: 'tez-layer-body-on-dark.svg',
  head: 'tez-layer-head.svg',
  headOnDark: 'tez-layer-head-on-dark.svg',
  wingLeft: 'tez-layer-wing-left.svg',
  wingRight: 'tez-layer-wing-right.svg',
} as const;

/** Меньше этого размера Тез не ставится. */
export const TEZ_MIN_SIZE = 16;
/** До этого размера включительно берётся значок, выше основной Тез с перьями. */
export const TEZ_ICON_MAX_SIZE = 40;

/** Какой файл Теза брать для размера в px и фона. null: Тез такого размера не ставится. */
export function pickTezAsset(size: number, onDark: boolean): TezAsset | null {
  if (size < TEZ_MIN_SIZE) return null;
  if (size <= TEZ_ICON_MAX_SIZE) return onDark ? 'iconOnDark' : 'icon';
  return onDark ? 'mainOnDark' : 'main';
}

/** Охранное поле: 1/6 размера Теза со всех сторон, без текста и значков. */
export function tezClearSpace(size: number): number {
  return Math.ceil(size / 6);
}

/** Логотип: только официальные файлы. Размеры в px нужны, чтобы страница не прыгала при загрузке. */
export const LOGO_ASSETS = {
  onLight: { file: 'smartup-logo-light-bg.png', width: 1428, height: 313 },
  onDark: { file: 'smartup-logo-dark-bg.png', width: 1085, height: 313 },
} as const;

/**
 * Значки установленного приложения рабочего места (план CMP1-2, решение 0351): PNG из docs/brand/logo/smartup-mark.svg,
 * собранные скриптом scripts/brand/app-icons.mjs без правки рисунка (знак на белом, 70% кадра). Копии в public/brand/app-icons.
 */
export const APP_ICONS = [
  { file: 'app-icon-180.png', size: 180 },
  { file: 'app-icon-192.png', size: 192 },
  { file: 'app-icon-512.png', size: 512 },
] as const;

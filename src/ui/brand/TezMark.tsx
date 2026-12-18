import { cn } from '@/ui/cn';
import { pickTezAsset, TEZ_ASSETS, TEZ_LAYERS, TEZ_POSES, type TezPose } from './tez-assets';

// Размеры Теза в интерфейсе и охранное поле для каждого (1/6 размера, tezClearSpace).
// Список закрытый: поле задаётся классом, а не вычисленным стилем.
const SIZES = {
  24: 'p-1',
  32: 'p-1.5',
  40: 'p-1.75',
  64: 'p-2.75',
  96: 'p-4',
  120: 'p-5',
} as const;

export type TezSize = keyof typeof SIZES;

// Размер сборки из слоёв под тот же размер Теза.
const BOX = { 24: 'size-6', 32: 'size-8', 40: 'size-10', 64: 'size-16', 96: 'size-24', 120: 'size-30' } as const;

const LAYER = 'absolute inset-0 size-full';

/** Один слой Теза: украшение, диктор его не читает. */
function Layer({ file, className }: { file: string; className?: string }) {
  // eslint-disable-next-line @next/next/no-img-element -- next/image нарушает CSP (docs/decisions/0002)
  return <img src={`/brand/tez/layers/${file}`} alt="" aria-hidden className={cn(LAYER, className)} />;
}

/**
 * "Думает" из четырёх слоёв (план U2, шаг U2-1): тело, крылья, голова; сборка повёрнута на курс 32°, как основной Тез.
 * Крылья машут около плеча (взмах полосы подсказки Smartup Web 11.11.2026) только с вариантом motion-safe, тело и голова
 * неподвижны.
 */
function LayeredTez({ size, onDark }: { size: TezSize; onDark?: boolean }) {
  const variant = (light: string, dark: string) =>
    onDark === undefined ? (
      <>
        <Layer file={light} className="dark:hidden" />
        <Layer file={dark} className="hidden dark:block" />
      </>
    ) : (
      <Layer file={onDark ? dark : light} />
    );
  return (
    <span data-tez-layers="" className={cn('relative block rotate-32', BOX[size])}>
      {variant(TEZ_LAYERS.body, TEZ_LAYERS.bodyOnDark)}
      <span className={cn(LAYER, 'origin-tez-wing-left motion-safe:animate-tez-wing-left')}>
        <Layer file={TEZ_LAYERS.wingLeft} />
      </span>
      <span className={cn(LAYER, 'origin-tez-wing-right motion-safe:animate-tez-wing-right')}>
        <Layer file={TEZ_LAYERS.wingRight} />
      </span>
      {variant(TEZ_LAYERS.head, TEZ_LAYERS.headOnDark)}
    </span>
  );
}

/**
 * Тез, герой бренда и лицо AI-помощника. Файл выбирается по размеру и фону.
 * Параметров поворота, отражения и цвета нет: гид бренда это запрещает.
 * На экране одновременно один крупный Тез (UX-B-04).
 *
 * onDark не задан: фон следует за темой, файл подбирается сам.
 * onDark задан: фон постоянный, например тёмная шапка в обеих темах.
 * pose: поза из пакета бренда под смысл экрана (TEZ_POSES); у позы один файл на оба фона.
 * motion: движение Теза (UX-B-03, токены --animate-tez-* слоя 3): thinking - единственный цикл, пока Тез готовит ответ,
 * Тез собран из слоёв и машет крыльями (план U2, шаг U2-1);
 * once - один взмах после "Помогло". Только с вариантом motion-safe: при настройке "меньше движения" Тез неподвижен.
 * inCircle: Тез внутри круга, который сам даёт охранное поле (HDK1 Д12); собственный отступ снимается. Снимать его
 * классом в className нельзя: тест hdk1-design следит.
 */
const MOTION = { thinking: 'motion-safe:animate-tez-think', once: 'motion-safe:animate-tez-wave' } as const;

export function TezMark({ size, onDark, pose, motion, inCircle, className }: { size: TezSize; onDark?: boolean; pose?: TezPose; motion?: keyof typeof MOTION; inCircle?: boolean; className?: string }) {
  const motionClass = motion ? MOTION[motion] : undefined;
  const field = inCircle ? undefined : SIZES[size];
  if (motion === 'thinking')
    return (
      <span data-tez={size > 40 ? 'main' : 'icon'} data-pose={pose} className={cn('inline-flex shrink-0', field, motionClass, className)}>
        <LayeredTez size={size} {...(onDark === undefined ? {} : { onDark })} />
      </span>
    );
  if (pose)
    return (
      <span data-tez={size > 40 ? 'main' : 'icon'} data-pose={pose} className={cn('inline-flex shrink-0', field, motionClass, className)}>
        {/* eslint-disable-next-line @next/next/no-img-element -- см. ниже: next/image нарушает CSP */}
        <img src={`/brand/tez/${TEZ_POSES[pose]}`} width={size} height={size} alt="" aria-hidden />
      </span>
    );
  const image = (dark: boolean, visibility?: string) => {
    const asset = pickTezAsset(size, dark);
    if (!asset) return null;
    return (
      // Обычный img: next/image добавляет встроенный стиль, который запрещает политика CSP,
      // а оптимизатор изображений в портале выключен (docs/decisions/0002).
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/brand/tez/${TEZ_ASSETS[asset]}`}
        // Без ранней загрузки обоих крупных вариантов, когда фон выбирает CSS или блок пока скрыт.
        loading={visibility && size > 40 ? 'lazy' : undefined}
        width={size}
        height={size}
        alt=""
        aria-hidden
        className={visibility}
      />
    );
  };
  return (
    <span data-tez={size > 40 ? 'main' : 'icon'} className={cn('inline-flex shrink-0', field, motionClass, className)}>
      {onDark === undefined ? (
        <>
          {image(false, 'dark:hidden')}
          {image(true, 'hidden dark:block')}
        </>
      ) : (
        image(onDark)
      )}
    </span>
  );
}

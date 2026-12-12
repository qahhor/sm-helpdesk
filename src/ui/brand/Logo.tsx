import { cn } from '@/ui/cn';
import { LOGO_ASSETS, TEZ_LAYERS } from './tez-assets';

/**
 * Логотип Smartup: официальный файл для светлого или тёмного фона, без подложки, рамки и тени.
 * Название продукта "Hub" пишется текстом рядом: отдельного логотипа у портала нет (ТЗ 8.13).
 *
 * onDark не задан: фон следует за темой. onDark задан: фон постоянный (тёмная шапка).
 * live: живой логотип "Феникс" в тёмной шапке (план U2, шаг U2-2; правила и кадры в live-logo.css). Только с onDark:
 * знак и надпись режутся из того же официального файла для тёмного фона, Тез собирается из слоёв пакета бренда.
 * hideProductNameOnPhone: на телефоне название продукта остаётся только для диктора.
 */
export function Logo({
  onDark,
  live = false,
  withProductName = false,
  hideProductNameOnPhone = false,
  className,
}: {
  onDark?: boolean;
  live?: boolean;
  withProductName?: boolean;
  hideProductNameOnPhone?: boolean;
  className?: string;
}) {
  const image = (dark: boolean, visibility?: string) => {
    const asset = dark ? LOGO_ASSETS.onDark : LOGO_ASSETS.onLight;
    return (
      // Обычный img: next/image добавляет встроенный стиль, который запрещает политика CSP,
      // а оптимизатор изображений в портале выключен (docs/decisions/0002).
      // eslint-disable-next-line @next/next/no-img-element
      <img src={`/brand/logo/${asset.file}`} width={asset.width} height={asset.height} alt="Smartup" className={cn('h-6 w-auto', visibility)} />
    );
  };
  return (
    <span className={cn('inline-flex items-center gap-2', className)}>
      {live && onDark ? (
        <LiveLogo />
      ) : onDark === undefined ? (
        <>
          {image(false, 'dark:hidden')}
          {image(true, 'hidden dark:block')}
        </>
      ) : (
        image(onDark)
      )}
      {withProductName && <span className={cn('text-lg font-semibold', hideProductNameOnPhone && 'max-tablet:sr-only')}>Hub</span>}
    </span>
  );
}

/* eslint-disable @next/next/no-img-element -- next/image нарушает CSP (docs/decisions/0002) */
/** Живой логотип: разметка по образцу Smartup Web 11.11.2026 (вариант D, режим .lv), стили в live-logo.css. */
function LiveLogo() {
  const { file, width, height } = LOGO_ASSETS.onDark;
  const src = `/brand/logo/${file}`;
  const layer = (name: string) => <img src={`/brand/tez/layers/${name}`} alt="" />;
  return (
    <span className="live-logo">
      <span className="live-logo-ring" aria-hidden />
      <span className="live-logo-sp" aria-hidden />
      <span className="live-logo-mark">
        <img src={src} width={width} height={height} alt="Smartup" />
      </span>
      <span className="live-logo-word" aria-hidden>
        <img src={src} width={width} height={height} alt="" />
      </span>
      <span className="live-logo-sheen" aria-hidden />
      <span className="live-logo-tez" aria-hidden>
        <span className="live-logo-t">
          {layer(TEZ_LAYERS.bodyOnDark)}
          <span className="live-logo-wl">{layer(TEZ_LAYERS.wingLeft)}</span>
          <span className="live-logo-wr">{layer(TEZ_LAYERS.wingRight)}</span>
          {layer(TEZ_LAYERS.headOnDark)}
        </span>
      </span>
    </span>
  );
}
/* eslint-enable @next/next/no-img-element */

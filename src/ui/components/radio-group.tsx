import { cn } from '@/ui/cn';

/** hint: пояснение под вариантом (UX6, К3): связано с переключателем через aria-describedby, в имя не входит. */
export type RadioOption = { value: string; label: string; hint?: string };

/**
 * Выбор одного варианта обычными переключателями: работает с клавиатуры и без скриптов.
 * Область нажатия каждого варианта не меньше 44 px (h-control в зоне клиента).
 * Варианты с пояснениями идут столбцом, остальные в строку. error: ошибка у группы (UX-C-10), связана с группой через
 * aria-describedby (aria-invalid у роли radio не поддерживается).
 * look (план U2, шаг U2-5и; холст "2 · Кабинет и обращения", метки Н1-Н2): "segmented" рисует варианты переключателем
 * вида ws-seg, "tiles" плитками в две колонки. Это те же переключатели: работают с клавиатуры и
 * без скриптов.
 */

const LOOK_LIST = {
  segmented: 'inline-flex max-w-full flex-wrap gap-0.5 self-start rounded-control bg-card p-0.75 ring-1 ring-input ring-inset',
  tiles: 'grid grid-cols-1 gap-2 tablet:grid-cols-2',
} as const;

const LOOK_OPTION = {
  segmented:
    'relative inline-flex min-h-control-small items-center rounded-control px-3 text-sm font-semibold text-secondary-foreground ' +
    'hover:bg-card-soft has-[:checked]:bg-foreground has-[:checked]:text-card has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
  tiles:
    'relative flex h-full flex-col gap-1 rounded-control bg-card p-3 shadow-hairline hover:bg-card-soft ' +
    'has-[:checked]:bg-selected has-[:checked]:shadow-primary-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
} as const;

/**
 * Вариант целиком (плитка или кнопка) это <label>, переключатель лежит прозрачным слоем поверх него: нажатие в любом
 * месте приходится на переключатель, цель нажатия равна варианту. Имя переключателя только подпись (aria-labelledby),
 * пояснение плитки связано через aria-describedby.
 */
const OVERLAY_INPUT = 'absolute inset-0 size-full cursor-pointer appearance-none rounded-control outline-none';

export function RadioGroup({
  name,
  legend,
  options,
  value,
  defaultValue,
  onChange,
  hint,
  error,
  className,
  look,
}: {
  name: string;
  legend: string;
  options: readonly RadioOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  hint?: string;
  error?: string;
  className?: string;
  look?: 'segmented' | 'tiles';
}) {
  const hintId = hint ? `radio-${name}-hint` : undefined;
  const errorId = error ? `radio-${name}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  const stacked = options.some((option) => option.hint);
  if (look) {
    return (
      <fieldset className={cn('flex flex-col gap-1', className)} aria-describedby={describedBy}>
        <legend className="mb-1 text-sm font-medium text-foreground">{legend}</legend>
        <div data-look={look} className={LOOK_LIST[look]}>
          {options.map((option) => {
            const optionHintId = option.hint ? `radio-${name}-${option.value}-hint` : undefined;
            const optionLabelId = `radio-${name}-${option.value}-label`;
            return (
              <label key={option.value} className={LOOK_OPTION[look]}>
                <input
                  type="radio"
                  name={name}
                  value={option.value}
                  className={OVERLAY_INPUT}
                  aria-labelledby={optionLabelId}
                  aria-describedby={optionHintId}
                  {...(value !== undefined ? { checked: value === option.value, onChange: () => onChange?.(option.value) } : { defaultChecked: defaultValue === option.value })}
                />
                <span id={optionLabelId} className={look === 'tiles' ? 'font-semibold' : undefined}>
                  {option.label}
                </span>
                {option.hint && (
                  <span id={optionHintId} className="text-sm text-muted-foreground">
                    {option.hint}
                  </span>
                )}
              </label>
            );
          })}
        </div>
        {hint && (
          <p id={hintId} className="text-sm text-muted-foreground">
            {hint}
          </p>
        )}
        {error && (
          <p id={errorId} className="text-sm text-destructive-on-bg">
            {error}
          </p>
        )}
      </fieldset>
    );
  }
  return (
    <fieldset className={cn('flex flex-col gap-1', className)} aria-describedby={describedBy}>
      <legend className="mb-1 text-sm font-medium text-foreground">{legend}</legend>
      <div className={stacked ? 'flex flex-col gap-1' : 'flex flex-wrap gap-x-6'}>
        {options.map((option) => {
          const optionHintId = option.hint ? `radio-${name}-${option.value}-hint` : undefined;
          return (
            <div key={option.value} className="flex flex-col">
              <label className="inline-flex min-h-control items-center gap-3">
                <input
                  type="radio"
                  name={name}
                  value={option.value}
                  className="size-5 accent-primary"
                  aria-describedby={optionHintId}
                  {...(value !== undefined ? { checked: value === option.value, onChange: () => onChange?.(option.value) } : { defaultChecked: defaultValue === option.value })}
                />
                {option.label}
              </label>
              {option.hint && (
                <p id={optionHintId} className="ps-8 text-sm text-muted-foreground">
                  {option.hint}
                </p>
              )}
            </div>
          );
        })}
      </div>
      {hint && (
        <p id={hintId} className="text-sm text-muted-foreground">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-destructive-on-bg">
          {error}
        </p>
      )}
    </fieldset>
  );
}

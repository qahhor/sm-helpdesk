import { cn } from '@/ui/cn';
import type { RadioOption } from './radio-group';

/**
 * Выбор одного варианта переключателем вида ws-seg ("segmented") или плитками в две колонки ("tiles"): план U2, шаг
 * U2-5и; холст "2 · Кабинет и обращения", метки Н1-Н2. Это обычные переключатели: работают с клавиатуры и без скриптов.
 * Отдельно от RadioGroup, чтобы скрипты нового обращения не везли оба вида (бюджет ТЗ 8.9).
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

export function ChoiceGroup({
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
  layout,
  required,
}: {
  name: string;
  legend: string;
  options: readonly RadioOption[];
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  hint?: string;
  /** Ошибка у группы (UX-C-10): связана с группой через aria-describedby. */
  error?: string;
  className?: string;
  look: 'segmented' | 'tiles';
  layout?: 'stack' | 'split';
  required?: boolean;
}) {
  const tiles = look === 'tiles';
  const marked = tiles || layout !== undefined;
  const hintId = hint ? `radio-${name}-hint` : undefined;
  const errorId = error ? `radio-${name}-error` : undefined;
  const choose = (option: RadioOption) =>
    value !== undefined ? { checked: value === option.value, onChange: () => onChange?.(option.value) } : { defaultChecked: defaultValue === option.value };
  return (
    <fieldset className={cn('flex min-w-0 flex-col gap-1', layout && '@container wrap-anywhere', className)} aria-describedby={[hintId, errorId].filter(Boolean).join(' ') || undefined}>
      <legend data-required={required || undefined} className={cn('mb-1 text-sm text-foreground', marked ? 'font-semibold' : 'font-medium')}>{legend}</legend>
      <div data-look={look} className={layout ? cn('grid grid-cols-1 gap-1 rounded-control bg-card-soft p-1', layout === 'split' && '@min-[17rem]:grid-cols-[auto_auto]') : LOOK_LIST[look]}>
        {options.map((option) => {
          const optionHintId = option.hint ? `radio-${name}-${option.value}-hint` : undefined;
          const optionLabelId = `radio-${name}-${option.value}-label`;
          return (
            <label key={option.value} className={cn(
              layout
                ? 'relative flex min-h-control items-center gap-2 rounded-control px-2 py-1 text-sm font-medium text-secondary-foreground hover:bg-card has-[:checked]:bg-selected has-[:checked]:text-selected-foreground has-[:checked]:shadow-primary-ring has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring'
                : LOOK_OPTION[look],
              tiles && 'ps-9',
              marked && 'group',
            )}>
              <input
                type="radio"
                required={required}
                name={name}
                value={option.value}
                className={OVERLAY_INPUT}
                aria-labelledby={optionLabelId}
                aria-describedby={[optionHintId, errorId].filter(Boolean).join(' ') || undefined}
                {...choose(option)}
              />
              {marked && (
                <span aria-hidden className={cn(
                  'pointer-events-none flex size-4 shrink-0 items-center justify-center rounded-chip border border-input bg-card group-has-[:checked]:border-primary group-has-[:checked]:bg-primary group-has-[:checked]:after:size-1.5 group-has-[:checked]:after:rounded-chip group-has-[:checked]:after:bg-primary-foreground',
                  tiles && 'absolute start-3 top-4',
                )} />
              )}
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
        <p id={hintId} aria-live={layout ? 'polite' : undefined} className="text-sm text-muted-foreground">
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

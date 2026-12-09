import { cn } from '@/ui/cn';

/** hint: пояснение под вариантом (UX6, К3): связано с переключателем через aria-describedby, в имя не входит. */
export type RadioOption = { value: string; label: string; hint?: string };

/**
 * Выбор одного варианта обычными переключателями: работает с клавиатуры и без скриптов.
 * Область нажатия каждого варианта не меньше 44 px (h-control в зоне клиента).
 * Варианты с пояснениями идут столбцом, остальные в строку. error: ошибка у группы (UX-C-10), связана с группой через
 * aria-describedby (aria-invalid у роли radio не поддерживается).
 */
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
}) {
  const hintId = hint ? `radio-${name}-hint` : undefined;
  const errorId = error ? `radio-${name}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined;
  const stacked = options.some((option) => option.hint);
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

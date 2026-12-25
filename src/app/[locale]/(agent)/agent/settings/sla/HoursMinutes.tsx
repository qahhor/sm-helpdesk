import { Input } from '@/ui/components/input';

/** Срок часами и минутами: один ввод для общих сроков и сроков категории (план HDR2, 1.1). */
export function HoursMinutes({ id, name, hours, minutes, placeholders, error, labels, inputClassName }: {
  /** Идентификаторы поля часов и поля минут. */
  id: { hours: string; minutes: string };
  /** Начало имени поля: "p1" даёт p1.hours и p1.minutes. */
  name: string;
  hours: string;
  minutes: string;
  /** Общий срок серым, когда поля можно оставить пустыми. */
  placeholders?: { hours: string; minutes: string };
  error?: string;
  labels: { hours: string; minutes: string; hoursOf: string; minutesOf: string };
  inputClassName?: string;
}) {
  const errorId = error ? `${id.hours}-error` : undefined;
  const field = (key: 'hours' | 'minutes', max: number, value: string, label: string, unit: string) => (
    <div className="flex items-center gap-1.5">
      <Input
        id={id[key]}
        name={`${name}.${key}`}
        type="number"
        min={0}
        max={max}
        defaultValue={value}
        placeholder={placeholders?.[key]}
        aria-label={label}
        aria-invalid={error ? true : undefined}
        aria-describedby={errorId}
        className={inputClassName ?? 'w-24 shrink-0 scroll-mt-24 px-2'}
      />
      <span className="text-sm text-secondary-foreground" aria-hidden="true">{unit}</span>
    </div>
  );
  return (
    <>
      {/* Поля не сжимаются: на 600 px строка переносится (проверка раскладки agent-layout). */}
      <div className="flex flex-wrap items-center gap-2">
        {field('hours', 168, hours, labels.hoursOf, labels.hours)}
        {field('minutes', 59, minutes, labels.minutesOf, labels.minutes)}
      </div>
      {error && <p id={errorId} className="text-sm text-destructive-on-bg">{error}</p>}
    </>
  );
}

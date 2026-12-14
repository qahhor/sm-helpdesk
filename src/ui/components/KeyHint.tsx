import { cn } from '@/ui/cn';

/**
 * Подсказка клавиши (план U2, шаг U2-4а; решение 0384; лист UX холста): мелко и серым рядом с действием, всегда на
 * виду. Признак data-key-hint: по нему выключатель в профиле сотрудника прячет все подсказки (шаг U2-4б). Несколько
 * клавиш одного действия ("J K строки", шаг U2-12б) идут отдельными kbd.
 */
export function KeyHint({ keys, label, className }: { keys: string | readonly string[]; label: string; className?: string }) {
  return (
    <span data-key-hint="" className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
      {(typeof keys === 'string' ? [keys] : keys).map((key) => (
        <kbd key={key} className="rounded-chip border border-border bg-card-soft px-1.5 font-sans">
          {key}
        </kbd>
      ))}
      {label}
    </span>
  );
}

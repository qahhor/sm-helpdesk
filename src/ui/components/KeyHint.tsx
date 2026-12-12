import { cn } from '@/ui/cn';

/**
 * Подсказка клавиши (план U2, шаг U2-4а; решение 0354; лист UX холста): мелко и серым рядом с действием, всегда на
 * виду. Признак data-key-hint: по нему выключатель в профиле сотрудника прячет все подсказки (шаг U2-4б).
 */
export function KeyHint({ keys, label, className }: { keys: string; label: string; className?: string }) {
  return (
    <span data-key-hint="" className={cn('inline-flex items-center gap-1.5 text-xs text-muted-foreground', className)}>
      <kbd className="rounded-chip border border-border bg-card-soft px-1.5 font-sans">{keys}</kbd>
      {label}
    </span>
  );
}

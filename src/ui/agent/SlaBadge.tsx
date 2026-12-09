import { StatusLabel, type StatusTone } from '@/ui/components/StatusLabel';

// Срок SLA в очереди и в обращении (UX-A-08): три состояния текстом и цветом. Цвета из токенов меток.

export type SlaPhase = 'calm' | 'soon' | 'breached';

const TONE: Record<SlaPhase, StatusTone> = { calm: 'gray', soon: 'orange', breached: 'danger' };

/**
 * Ключ подписи по рабочим минутам до срока: "41 мин", "2 ч", "нарушен". Часы округляются вниз. "Нарушен" только когда
 * срок наступил (overdue): ночью и в выходной до срока в начале рабочего дня рабочих минут 0, а срок ещё впереди,
 * подпись тогда "к началу рабочего дня" (аудит 06.12.2026, С1).
 */
export function slaLabelKey(minutesLeft: number | null, overdue: boolean): { key: 'minutes' | 'hours' | 'breached' | 'workStart' | 'none'; value: number } {
  if (minutesLeft === null) return { key: 'none', value: 0 };
  if (overdue) return { key: 'breached', value: 0 };
  if (minutesLeft <= 0) return { key: 'workStart', value: 0 };
  if (minutesLeft < 60) return { key: 'minutes', value: minutesLeft };
  return { key: 'hours', value: Math.floor(minutesLeft / 60) };
}

/**
 * wasBreached: подпись "срок был нарушен" (аудит 06.12.2026, С3, решение 0318). После понижения приоритета нарушение
 * остаётся в отчёте и в очереди "Срок нарушен", поэтому значок показывает его красным рядом с новым сроком.
 */
export function SlaBadge({ phase, label, wasBreached }: { phase: SlaPhase; label: string; wasBreached?: string }) {
  return (
    <span data-sla={phase} className={wasBreached ? 'inline-flex flex-wrap items-center gap-1' : undefined}>
      {wasBreached && (
        <span data-sla-was-breached="">
          <StatusLabel tone="danger">{wasBreached}</StatusLabel>
        </span>
      )}
      <StatusLabel tone={TONE[phase]}>{label}</StatusLabel>
    </span>
  );
}

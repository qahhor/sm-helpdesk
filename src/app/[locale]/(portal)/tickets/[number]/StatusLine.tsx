import { ArrowDown, Check, CircleCheck, Clock, MessageCircleReply } from 'lucide-react';
import type { ReactNode } from 'react';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { cn } from '@/ui/cn';

// Линейка состояния обращения (UX-C-05, FR-TK-17): Создано, В работе, Решено, текущий шаг и чей ход.
// Шаг отмечен текстом и значком, а не только цветом. С шага U2-5к плана U2 вид по холсту (метка Т1): полосы 6 px над
// подписями шагов, чей ход полосой со значком часов на подложке выбора.

export type StatusLineLabels = { label: string; created: string; work: string; resolved: string; current: string; turn: string };

const STEP_OF: Record<string, number> = { new: 0, in_progress: 1, waiting_customer: 1, in_development: 1, resolved: 2, closed: 2 };

export function StatusLine({ status, labels, deadline, jump }: {
  status: string;
  labels: StatusLineLabels;
  deadline?: ReactNode;
  jump?: { href: '#field-body' | '#ticket-actions'; label: string };
}) {
  const current = STEP_OF[status] ?? 0;
  const steps = [labels.created, labels.work, labels.resolved];
  const finished = status === 'closed';
  const Icon = finished ? CircleCheck : status === 'waiting_customer' || status === 'resolved' ? MessageCircleReply : Clock;
  return (
    <Card className="min-w-0 overflow-hidden">
      <div data-turn-strip="" className={cn('flex flex-wrap items-center justify-between gap-2 px-4 py-3', finished ? 'bg-card-soft' : 'bg-selected')}>
        <div className="flex min-w-0 flex-1 items-center gap-3">
          <Icon className={cn('hidden size-5 shrink-0 tablet:block', finished ? 'text-success' : 'text-link')} aria-hidden />
          <div className="flex min-w-0 flex-col gap-0.5">
            <p className="font-semibold wrap-anywhere">{labels.turn}</p>
            {deadline}
          </div>
        </div>
        {jump && (
          <Button asChild size="small">
            <a href={jump.href}>{jump.label}<ArrowDown className="size-4" aria-hidden /></a>
          </Button>
        )}
      </div>
      <ol aria-label={labels.label} className="grid grid-cols-3 gap-2 px-4 py-3">
        {steps.map((step, index) => (
          <li
            key={step}
            aria-current={index === current ? 'step' : undefined}
            className={cn('flex min-w-0 flex-col gap-1.5 text-sm', index <= current ? 'font-semibold text-foreground' : 'text-muted-foreground')}
          >
            <span data-step-bar="" aria-hidden="true" className={cn('h-1.5 rounded-chip', index <= current ? 'bg-primary' : 'bg-border')} />
            <span className="inline-flex min-w-0 flex-wrap items-center gap-1">
              {index < current && <Check className="size-4 shrink-0" aria-hidden />}
              <span className="wrap-anywhere">{step}</span>
              {index === current && <span className="sr-only">{labels.current}</span>}
            </span>
          </li>
        ))}
      </ol>
    </Card>
  );
}

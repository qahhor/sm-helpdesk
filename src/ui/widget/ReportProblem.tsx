import type { ReactNode } from 'react';
import { Button } from '@/ui/components/button';
import { KnownProblemBanner } from '@/ui/components/KnownProblemBanner';
import { fill, useWidget } from './session';

export type KnownProblem = { number: number; status: string; publicTitle: string; publicBody: string; workaround: { number: number; slug: string; title: string } | null };

export default function ReportProblem({ problem, sending, onOpen, onAffected, onOther, children }: {
  problem: KnownProblem;
  sending: boolean;
  onOpen: (reference: string) => void;
  onAffected: () => void;
  onOther: () => void;
  children: ReactNode;
}) {
  const { labels: l } = useWidget();
  const { workaround } = problem;
  return (
    <KnownProblemBanner
      testId="widget-known-problem"
      heading={l['problems.heading'] ?? ''}
      title={problem.publicTitle}
      status={fill(l['problems.status'] ?? '', { status: l[`problems.statuses.${problem.status}`] ?? '' })}
      workaround={workaround && {
        label: l['problems.workaround'] ?? '',
        link: (
          <Button variant="secondary" size="small" onClick={() => onOpen(`${workaround.number}-${workaround.slug}`)}>
            {l['problems.openWorkaround']}
          </Button>
        ),
      }}
    >
      {children}
      <Button onClick={onAffected} disabled={sending} aria-busy={sending || undefined}>
        {sending ? l['problems.sending'] : l['problems.affected']}
      </Button>
      <p className="text-sm">{l['problems.affectedHint']}</p>
      <Button variant="ghost" className="self-start" onClick={onOther}>
        {l['problems.other']}
      </Button>
    </KnownProblemBanner>
  );
}

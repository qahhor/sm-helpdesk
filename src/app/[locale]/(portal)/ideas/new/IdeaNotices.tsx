import { useEffect, useRef } from 'react';
import { Alert } from '@/ui/components/alert';
import { FormError, revealError } from '@/ui/components/FormError';
import type { NewIdeaLabels } from './NewIdeaForm';
import type { NewIdeaState } from './actions';

export function IdeaError({ state, message }: { state: NewIdeaState; message: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => revealError(ref.current), [state]);
  return <FormError ref={ref} testId="idea-form-error">{message}</FormError>;
}

export function Findings({ labels, warned }: { labels: NewIdeaLabels; warned: string[] }) {
  return (
    <div data-testid="idea-findings">
      <Alert>
        <p className="font-semibold">{labels.findingsTitle}</p>
        <ul className="list-disc ps-5">
          {warned.map((kind) => (
            <li key={kind}>{labels.findings[kind] ?? labels.findings.internal}</li>
          ))}
        </ul>
      </Alert>
      <input type="hidden" name="confirm" value="1" />
    </div>
  );
}

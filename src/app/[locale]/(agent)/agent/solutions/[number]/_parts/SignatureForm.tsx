'use client';

import { useActionState, useState } from 'react';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { bindSignatureAction } from '../../actions';
import { SectionTitle } from '@/ui/components/typography';

export type SignatureFormLabels = Record<'title' | 'code' | 'codeHint' | 'text' | 'textHint' | 'add' | 'invalid' | 'taken' | 'failed', string>;

/** Привязка ошибки к решению. При отказе набранное остаётся в полях, причина стоит под текстом ошибки. */
export function SignatureForm({ number, labels }: { number: number; labels: SignatureFormLabels }) {
  const [state, action] = useActionState(bindSignatureAction, null);
  // Поля держит состояние: React очищает форму после действия, а ввод при отказе терять нельзя.
  const [code, setCode] = useState('');
  const [text, setText] = useState('');
  const error = !state ? null : state.reason === 'taken' ? labels.taken.replace('{number}', state.number) : state.reason === 'invalid' ? labels.invalid : labels.failed;
  const invalid = error ? true : undefined;
  return (
    <form action={action} className="flex flex-col gap-3" aria-label={labels.title}>
      <SectionTitle as="h3" size="sub">{labels.title}</SectionTitle>
      <input type="hidden" name="number" value={number} />
      <div className="flex flex-col gap-1">
        <Label htmlFor="signature-code">{labels.code}</Label>
        <Input id="signature-code" name="errorCode" value={code} onChange={(event) => setCode(event.target.value)} maxLength={80} autoComplete="off" aria-invalid={invalid} aria-describedby={error ? 'signature-code-hint signature-error' : 'signature-code-hint'} className="max-w-xs" />
        <p id="signature-code-hint" className="text-sm text-muted-foreground">{labels.codeHint}</p>
      </div>
      <div className="flex flex-col gap-1">
        <Label htmlFor="signature-text">{labels.text}</Label>
        <Textarea id="signature-text" name="errorText" value={text} onChange={(event) => setText(event.target.value)} maxLength={2000} aria-invalid={invalid} aria-describedby={error ? 'signature-text-hint signature-error' : 'signature-text-hint'} className="min-h-20" />
        <p id="signature-text-hint" className="text-sm text-muted-foreground">{labels.textHint}</p>
        <p id="signature-error" role="alert" className="text-sm text-destructive-on-bg">{error}</p>
      </div>
      <SubmitButton variant="secondary" size="small" className="self-start">{labels.add}</SubmitButton>
    </form>
  );
}

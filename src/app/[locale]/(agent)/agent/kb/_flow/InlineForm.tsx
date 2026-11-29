'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { Button } from '@/ui/components/button';
import { Label } from '@/ui/components/label';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';

// Короткая форма текста по кнопке (веха K2, задача 7; UX-W-14): "Замечание к абзацу" и "Ответить". Кнопка раскрывает
// поле (aria-expanded, aria-controls) и переводит в него фокус: замечание пишется с клавиатуры без мыши. Отправка
// серверным действием, страница открывается заново с итогом.

export function InlineForm({
  action,
  hidden,
  toggle,
  toggleName,
  field,
  submit,
  maxLength,
  testId,
}: {
  action: (form: FormData) => Promise<void>;
  hidden: Record<string, string>;
  /** Подпись кнопки и её полное имя для экранного чтения (с номером абзаца). */
  toggle: string;
  toggleName: string;
  field: string;
  submit: string;
  maxLength: number;
  testId?: string;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const area = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (open) area.current?.focus();
  }, [open]);
  return (
    <div className="flex flex-col gap-2" data-testid={testId}>
      <Button variant="ghost" size="small" className="self-start" aria-expanded={open} aria-controls={`${id}-form`} aria-label={toggleName} onClick={() => setOpen((value) => !value)}>
        {toggle}
      </Button>
      {/* Форма в разметке всегда (на неё ссылается aria-controls), до нажатия скрыта. */}
      <form id={`${id}-form`} action={action} hidden={!open} className={open ? 'flex flex-col gap-2' : 'hidden'}>
          {Object.entries(hidden).map(([name, value]) => (
            <input key={name} type="hidden" name={name} value={value} />
          ))}
          <Label htmlFor={`${id}-body`}>{field}</Label>
          <Textarea ref={area} id={`${id}-body`} name="body" required maxLength={maxLength} className="min-h-20" />
          <SubmitButton size="small" className="self-start">
            {submit}
          </SubmitButton>
      </form>
    </div>
  );
}

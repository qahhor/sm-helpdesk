'use client';

import { useEffect, useRef, useState } from 'react';
import { useFormStatus } from 'react-dom';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle } from '@/ui/components/dialog';

// "Отправить снова" с подтверждением: отправка письма необратима, окно называет число выбранных писем. Флажки стоят в
// таблице и ссылаются на форму атрибутом form, сама форма в окне. Кнопка подтверждения заблокирована на время запроса,
// второе нажатие на сервер не уходит (раньше двойное нажатие показывало "Снова в очереди: 0").

export const RETRY_FORM = 'mail-queue-retry';

export type RetryLabels = {
  intro: string;
  open: string;
  /** Заголовок окна по числу писем: titles[n] для n писем, от 0 до предела повтора. */
  titles: string[];
  text: string;
  none: string;
  confirm: string;
  sending: string;
  cancel: string;
  close: string;
};

/** Число выбранных писем: значения отмеченных флажков без повторов (у строки флажок есть в узком и в широком виде). */
function selected(): number {
  const boxes = document.querySelectorAll<HTMLInputElement>(`input[name="ids"][form="${RETRY_FORM}"]:checked`);
  return new Set([...boxes].map((box) => box.value)).size;
}

function Submit({ label, sending, onSettled }: { label: string; sending: string; onSettled: () => void }) {
  const { pending } = useFormStatus();
  const was = useRef(false);
  useEffect(() => {
    if (was.current && !pending) onSettled();
    was.current = pending;
  }, [pending, onSettled]);
  return (
    <Button type="submit" disabled={pending}>
      {pending ? sending : label}
    </Button>
  );
}

export function RetryForm({ action, labels }: { action: (form: FormData) => Promise<void>; labels: RetryLabels }) {
  const [open, setOpen] = useState(false);
  const [count, setCount] = useState(0);
  // Вторая отправка до того, как React заблокировал кнопку, отменяется здесь.
  const busy = useRef(false);
  const show = (next: boolean) => {
    if (busy.current) return;
    if (next) setCount(selected());
    setOpen(next);
  };
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-secondary-foreground">{labels.intro}</p>
      <Dialog open={open} onOpenChange={show}>
        <Button type="button" variant="secondary" onClick={() => show(true)}>
          {labels.open}
        </Button>
        <DialogContent closeLabel={labels.close}>
          <DialogTitle>{count > 0 ? labels.titles[Math.min(count, labels.titles.length - 1)] : labels.open}</DialogTitle>
          <DialogDescription>{count > 0 ? labels.text : labels.none}</DialogDescription>
          <form
            id={RETRY_FORM}
            action={action}
            onSubmit={(event) => {
              if (busy.current) event.preventDefault();
              else busy.current = true;
            }}
            className="flex flex-wrap justify-end gap-2"
          >
            <DialogClose asChild>
              <Button variant="secondary">{labels.cancel}</Button>
            </DialogClose>
            {count > 0 && (
              <Submit
                label={labels.confirm}
                sending={labels.sending}
                onSettled={() => {
                  busy.current = false;
                  setOpen(false);
                }}
              />
            )}
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}

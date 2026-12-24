'use client';

import { BookOpenCheck, ExternalLink } from 'lucide-react';
import { createContext, type ReactNode, useContext, useState } from 'react';
import { Link } from '@/i18n/navigation';
import { Button } from '@/ui/components/button';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/ui/components/dialog';
import { Checklist, type CheckLabels } from '../../playbooks/Checklist';

type Content = {
  items: string[];
  labels: CheckLabels & { open: string; close: string; help: string; catalog: string };
  heading: string;
  catalogHref: string;
  regulation: ReactNode;
};
const GuideContext = createContext<(Content & { marked: number[]; setMarked: (values: number[]) => void }) | null>(null);

// Состояние ограничено шапкой одного обращения и одной версией списка проверок.
// В каталог, ответ клиенту и локальное хранилище отметки не попадают.
export function TicketGuideScope({ guide, children }: { guide: Content | null; children: ReactNode }) {
  const [marked, setMarked] = useState<number[]>([]);
  return <GuideContext.Provider value={guide && { ...guide, marked, setMarked }}>{children}</GuideContext.Provider>;
}

export function GuideSteps({ transfer = false }: { transfer?: boolean }) {
  const guide = useContext(GuideContext);
  if (!guide) return null;
  const { regulation, items, labels, heading, marked, setMarked, catalogHref } = guide;
  return (
    <fieldset className="flex min-w-0 flex-col gap-2">
      <legend className="mb-1 text-sm font-semibold wrap-anywhere">{heading}</legend>
      {regulation}
      <Checklist items={items} labels={labels} marked={marked} onChange={setMarked} submit={transfer} />
      <Link href={catalogHref} target="_blank" rel="noopener" className="inline-flex min-h-control-small items-center gap-2 self-start rounded-control text-sm font-medium text-link outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
        <ExternalLink className="size-4" aria-hidden />{labels.catalog}
      </Link>
    </fieldset>
  );
}

export function TicketPlaybook() {
  const guide = useContext(GuideContext);
  if (!guide) return null;
  const { labels, items, marked } = guide;
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button size="small" variant="ghost" className="gap-1.5 bg-selected px-2 text-selected-foreground">
          <BookOpenCheck className="size-4 shrink-0" aria-hidden />
          {labels.open}
          {!!items.length && <span className="text-caption tabular-nums">{marked.length}/{items.length}</span>}
        </Button>
      </DialogTrigger>
      <DialogContent closeLabel={labels.close} className="gap-3 p-4 tablet:p-5">
        <DialogTitle className="pe-10">{labels.open}</DialogTitle>
        <DialogDescription>{labels.help}</DialogDescription>
        <GuideSteps />
        <DialogClose asChild><Button className="self-end">{labels.close}</Button></DialogClose>
      </DialogContent>
    </Dialog>
  );
}

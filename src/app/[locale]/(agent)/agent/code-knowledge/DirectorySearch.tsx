import { Search } from 'lucide-react';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { Card } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { deskHref, deskPath, deskQuery, type Desk } from './desk';

export async function DirectorySearch({ desk, view, find, count }: { desk: Desk; view: 'modules' | 'scans'; find: string; count: number }) {
  const t = await getTranslations('agent.codeKnowledge');
  const placeholder = t(view === 'modules' ? 'desk.findModule' : 'desk.findScan');
  return (
    <Card className="p-3">
      <form method="get" role="search" aria-label={placeholder} key={find} className="flex min-w-0 flex-wrap items-center gap-2">
        {Array.from(new URLSearchParams(deskQuery(desk))).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        <Input type="search" name="find" aria-label={placeholder} placeholder={placeholder} defaultValue={find} maxLength={120} className="min-w-0 flex-1" />
        <SubmitButton className="h-field max-tablet:px-3"><Search aria-hidden className="size-4" /><span className="max-tablet:sr-only">{t('filters.apply')}</span></SubmitButton>
        {find && <Link href={deskHref(desk, {}, `${deskPath}/${view}`)} className="text-sm text-link hover:underline">{t('desk.reset')}</Link>}
        <span className="text-sm tabular-nums text-secondary-foreground max-tablet:basis-full">{t('desk.found', { count })}</span>
      </form>
    </Card>
  );
}

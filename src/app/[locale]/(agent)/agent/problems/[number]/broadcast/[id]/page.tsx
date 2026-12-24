import { SectionTitle } from '@/ui/components/typography';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { firstParam } from '@/lib/search-params';
import { HDP_ERROR_CODES, parseProblemRef, problemRef } from '@/modules/hdp/api';
import { broadcastDraft } from '@/modules/hdp/api/broadcasts';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Textarea } from '@/ui/components/textarea';
import { confirmBroadcastAction, prepareBroadcastAction } from '../../../actions';
import { Link } from '@/i18n/navigation';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { PUBLIC_FINDING_KINDS } from '@/modules/hdp/api';
import { KeptForm } from '../../../KeptForm';

const TRANSLATION_WAIT_MS = 2 * 60_000;

export const generateMetadata = localizedTitle('agent.problems.broadcast.title');

// Подтверждение рассылки по известной проблеме (ТЗ 8.12 "Написать обновление всем", 11.14; план M5c, задача 5,
// решение 17): текст на языке автора, переводы на языки получателей рядом (машинный перевод только предложение:
// уходит то, что стоит в поле при подтверждении), "Получат: N обращений, M организаций" и подтверждение. Для
// закрытия то же окно с итоговым текстом: после подтверждения обращения перейдут в "Решено".


export default async function BroadcastConfirmPage({ params, searchParams }: { params: Promise<{ number: string; id: string }>; searchParams: Promise<{ status?: string; kinds?: string }> }) {
  const staff = await requireStaffActor();
  const { number: raw, id } = await params;
  const number = parseProblemRef(raw);
  if (!number) notFound();
  const draft = await broadcastDraft(staff, id);
  if (!draft) notFound();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.problems');
  const search = await searchParams;
  const status = firstParam(search.status) ?? '';
  const code = status.startsWith('error-') ? status.slice(6) : null;
  const kinds = (firstParam(search.kinds) ?? '')
    .split(',')
    .filter((k) => (PUBLIC_FINDING_KINDS as readonly string[]).includes(k))
    .map((k) => s(`findings.${k}`))
    .join(', ');
  const locale = await getLocale();
  const kept = { findings: s('form.findings'), reauth: s('form.reauth'), reauthHref: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/problems/${number}/broadcast/${id}`)}` };
  const others = draft.locales.filter((l) => l !== draft.sourceLocale);
  // Перевод ставится задачей при подготовке: первые 2 минуты его ещё ждут (план HDP1, Д, У3).
  const waiting = new Date().getTime() - draft.modifiedOn.getTime() < TRANSLATION_WAIT_MS;
  const self = `/agent/problems/${number}/broadcast/${draft.broadcastId}`;
  const title = draft.kind === 'closing' ? s('broadcast.closeTitle') : s('broadcast.title');
  return (
    <>
      <PageHeader
        title={`${problemRef(number)}  ${title}`}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: '/agent/problems' }, { label: problemRef(number), href: `/agent/problems/${number}?tab=updates` }, { label: title }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-4" data-testid="broadcast-confirm">
        {code && <Alert tone="danger">{s(`errors.${(HDP_ERROR_CODES as readonly string[]).includes(code) ? code : 'forbidden'}`, { kinds })}</Alert>}
        {draft.status !== 'draft' && <Alert>{s('broadcast.alreadySent')}</Alert>}
        <Alert>
          <StatusLabel tone={draft.kind === 'closing' ? 'orange' : 'blue'}>{title}</StatusLabel>
          <p className="mt-2 font-medium" data-testid="broadcast-recipients">{s('broadcast.recipients', { tickets: draft.recipients, orgs: draft.orgs })}</p>
          {draft.kind === 'closing' && <p>{s('broadcast.closeHint')}</p>}
        </Alert>
        {draft.status === 'draft' && (
          <details className="rounded-card border border-border bg-card p-4" data-testid="broadcast-edit">
            <summary className="cursor-pointer font-medium">{s('broadcast.editOriginal')}</summary>
            <KeptForm action={prepareBroadcastAction} labels={kept} className="mt-3 flex flex-col gap-2">
              <input type="hidden" name="number" value={number} />
              <input type="hidden" name="kind" value={draft.kind} />
              <input type="hidden" name="locale" value={draft.sourceLocale} />
              <Label htmlFor="broadcast-original-edit">{draft.kind === 'closing' ? s('broadcast.closeBody') : s('broadcast.body')}</Label>
              <Textarea id="broadcast-original-edit" name="body" rows={4} maxLength={5000} defaultValue={draft.body} lang={draft.sourceLocale} aria-describedby="broadcast-original-edit-hint" />
              <p id="broadcast-original-edit-hint" className="text-xs text-muted-foreground">
                {s('broadcast.editHint')}
              </p>
              <SubmitButton variant="secondary" className="self-start">
                {s('broadcast.saveOriginal')}
              </SubmitButton>
            </KeptForm>
          </details>
        )}
        <KeptForm action={confirmBroadcastAction} labels={kept} className="flex flex-col gap-4" testId="broadcast-confirm-form">
          <input type="hidden" name="number" value={number} />
          <input type="hidden" name="broadcastId" value={draft.broadcastId} />
          <Card>
            <CardHeader>
              <SectionTitle>{s('broadcast.original', { locale: draft.sourceLocale.toUpperCase() })}</SectionTitle>
            </CardHeader>
            <CardContent lang={draft.sourceLocale}>
              <p className="whitespace-pre-wrap break-words" data-testid="broadcast-original">{draft.body}</p>
            </CardContent>
          </Card>
          {others.map((lang) => (
            <Card key={lang}>
              <CardContent className="flex flex-col gap-1 pt-6" lang={lang}>
                <Label htmlFor={`broadcast-${lang}`}>{s('broadcast.translation', { locale: lang.toUpperCase() })}</Label>
                <Textarea id={`broadcast-${lang}`} name={`text-${lang}`} rows={4} maxLength={5000} defaultValue={draft.machine[lang] ?? ''} aria-describedby={`broadcast-${lang}-hint`} />
                <p id={`broadcast-${lang}-hint`} className="text-xs text-muted-foreground" data-translation-state={draft.machine[lang] ? 'ready' : waiting ? 'waiting' : 'none'}>
                  {draft.machine[lang] ? s('broadcast.machineHint') : waiting ? s('broadcast.translating') : s('broadcast.noMachine')}
                </p>
                {!draft.machine[lang] && waiting && (
                  <Link href={self} className="self-start text-sm text-link underline-offset-2 hover:underline">
                    {s('broadcast.refresh')}
                  </Link>
                )}
              </CardContent>
            </Card>
          ))}
          {others.length > 0 && (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" name="fallback" className="mt-1" />
              <span>{s('broadcast.fallback')}</span>
            </label>
          )}
          <SubmitButton className="self-start" variant={draft.kind === 'closing' ? 'danger' : 'primary'} disabled={draft.status !== 'draft'}>
            {draft.kind === 'closing' ? s('broadcast.confirmClose') : s('broadcast.confirm')}
          </SubmitButton>
        </KeptForm>
      </div>
    </>
  );
}

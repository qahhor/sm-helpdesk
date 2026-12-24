import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { ArrowLeft } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { aiPercent } from '@/lib/ai-format';
import { SectionTitle } from '@/ui/components/typography';
import { TicketReturn } from '../CodeTabs';
import { Checks } from '../Checks';
import { deskHref, deskQuery, parseDesk, type Search } from '../desk';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { firstParam } from '@/lib/search-params';
import { codeEntryCard, type CodeEntryCard } from '@/modules/hda/api/code-knowledge';
import { CODE_KINDS, CODE_READER_ROLES, CODE_TEMPLATE_LOCALES } from '@/modules/hda/api/constants';
import { isHdaError } from '@/modules/hda/api/agent-admin';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Textarea } from '@/ui/components/textarea';
import { approveEntryAction, rejectEntryAction } from '../actions';
import { EntryEditForm } from './EntryEditForm';
import { ApproveEntryForm, EntryDraftProvider } from './EntryDraft';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { CODE_CHANGE_TONE, CODE_STATUS_TONE } from '../status-tone';

export const generateMetadata = localizedTitle('agent.codeKnowledge.title');

// Карточка записи каталога ошибок (ТЗ 8.12 "Знания из кода", FR-CODE-02, 03, 12; план M8c, задача 4): шаблоны сообщения,
// условия, что проверить, место в коде ссылкой (объект, файл, строка). Кода в портале нет. "Утвердить", "Править",
// "Отклонить" для agent_l2, care, admin. Тексты агента выводятся обычным текстом.

const DONE = ['approved', 'rejected', 'edited'] as const;

function safeDecode(value: string): string | null {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

export default async function CodeEntryPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<Search> }) {
  const staff = await requireStaffActor({ roles: [...CODE_READER_ROLES] });
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.codeKnowledge');
  const c = await getTranslations('common');
  const d = await getDates();
  const locale = await getLocale();
  const key = safeDecode((await params).key);
  const search = await searchParams;
  const desk = parseDesk(search);
  const back = deskHref(desk);
  const context = deskQuery(desk);
  let card: CodeEntryCard;
  try {
    card = await codeEntryCard(staff, { key });
  } catch (error) {
    if (isHdaError(error) && (error.code === 'not_found' || error.code === 'invalid_input')) notFound();
    throw error;
  }
  const done = firstParam(search.done);
  const error = firstParam(search.error);
  const when = (date: Date) => d.dateTime(date);
  const hidden = <input type="hidden" name="key" value={card.key} />;
  // Версия, которую видит сотрудник: запись изменилась, пока страница открыта, будет conflict (находка I7).
  const versioned = (
    <>
      {hidden}
      <input type="hidden" name="context" value={context} />
      <input type="hidden" name="version" value={card.version} />
    </>
  );
  const primary = card.templates.find(t => t.locale === locale) ?? card.templates.find(t => t.locale === 'ru') ?? card.templates[0];
  const editable = card.status !== 'removed';
  return (
    <>
      <PageHeader
        title={<span className="break-all">{card.key}</span>}
        action={desk.ticket ? <TicketReturn number={desk.ticket} /> : undefined}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: back }, { label: card.key }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <Link href={back} data-testid="code-back" className="inline-flex min-h-control items-center gap-1 text-sm font-medium text-link hover:underline">
        <ArrowLeft className="size-4" aria-hidden />{s('desk.back')}
      </Link>
      {/* Общая отметка несохранённой правки для формы "Править" и кнопки "Утвердить" (HDA2, У9). */}
      <EntryDraftProvider>
      <div className="grid min-w-0 grid-cols-1 items-start gap-4 laptop:grid-cols-3">
        <div className="flex min-w-0 flex-col gap-4 laptop:col-span-2">
          {done && (DONE as readonly string[]).includes(done) && <Alert tone="success">{s(`card.done.${done}`)}</Alert>}
          {error && <Alert tone="danger">{s.has(`errors.${error}`) ? s(`errors.${error}`) : s('errors.not_found')}</Alert>}
          <Card>
            <CardContent className="flex min-w-0 flex-col gap-4 p-4 text-sm tablet:p-5" data-code-card>
              <p className="flex flex-wrap items-center gap-2">
                <StatusLabel tone={CODE_STATUS_TONE[card.status]}>{s(`statuses.${card.status}`)}</StatusLabel>
                {card.highlighted && <StatusLabel tone={CODE_CHANGE_TONE}>{s(`changes.${card.changeKind === 'changed' ? 'changed' : 'new'}`)}</StatusLabel>}
                {card.code && <span className="font-semibold">{card.code}</span>}
                {card.moduleCode && <Link className="break-all text-link hover:underline" href={deskHref(desk, { status: 'all', page: 0, q: '', module: card.moduleCode, kind: undefined, change: undefined })}>{card.moduleCode}</Link>}
                <span>{s(`kinds.${card.kind}`)}</span>
                <span className="text-secondary-foreground">
                  {s('columns.confidence')}: {aiPercent(card.confidence, locale)}
                </span>
              </p>
              <SectionTitle className="whitespace-pre-wrap wrap-anywhere">{primary?.template ?? s('card.template')}</SectionTitle>
              <div className="grid min-w-0 gap-3 tablet:grid-cols-2">
                <div className="min-w-0">
                  <SectionTitle as="h3" size="sub" className="mb-1">{s('card.conditions')}</SectionTitle>
                  <p className="whitespace-pre-wrap break-words">{card.conditions}</p>
                </div>
                <div className="min-w-0">
                  <SectionTitle as="h3" size="sub" className="mb-1">{s('card.userCause')}</SectionTitle>
                  <p className="whitespace-pre-wrap break-words">{card.userCause}</p>
                </div>
              </div>
              {card.status === 'removed' || card.status === 'rejected' ? (
                <div className="space-y-2 rounded-control bg-card-soft p-3 text-secondary-foreground">
                  <p>{s(`desk.help.${card.status}`)}</p>
                  <details>
                    <summary className="cursor-pointer font-medium">{s('card.whatToCheck')}</summary>
                    <ol className="list-decimal ps-5">{card.whatToCheck.map((step, i) => <li className="wrap-anywhere" key={i}>{step}</li>)}</ol>
                  </details>
                </div>
              ) : <Checks key={card.version} steps={card.whatToCheck} />}
              {card.templates.length > 1 && (
                <details className="border-t border-border pt-3">
                  <summary className="cursor-pointer font-medium text-link">{s('desk.translations')}</summary>
                  <ul className="mt-2 space-y-2">
                    {card.templates.map(template => (
                      <li key={template.locale} className="break-words" lang={template.locale}>
                        <span className="me-2 font-semibold uppercase">{template.locale}</span>{template.template}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              <details className="border-t border-border pt-3">
                <summary className="cursor-pointer font-medium text-link">{s('card.raisedIn')}</summary>
                <ul className="my-2 flex flex-col gap-1 font-mono text-xs">
                  {card.raisedIn.map((place, i) => (
                    <li key={i} className="break-all">
                      {place.line ? s('card.location', { object: place.object, path: place.path, line: place.line }) : s('card.locationNoLine', { object: place.object, path: place.path })}
                    </li>
                  ))}
                </ul>
                <p className="text-secondary-foreground">{s('card.raisedInHint')}</p>
                {card.scan && <Link href={deskHref(desk, {}, '/agent/code-knowledge/scans') + (context ? '&' : '?') + 'find=' + encodeURIComponent(card.scan.scanKey)} className="break-all text-link hover:underline">{s('card.scan', { scan: card.scan.scanKey, commit: card.scan.commit, date: when(card.scan.receivedOn) })}</Link>}
              </details>
              {card.approvedOn && <p className="text-secondary-foreground">{s('card.approvedOn', { date: when(card.approvedOn) })}</p>}
              {card.rejectReason && <p className="whitespace-pre-wrap break-words text-secondary-foreground">{s('card.rejectReason', { reason: card.rejectReason })}</p>}
            </CardContent>
          </Card>
          {editable && (
            <details className="rounded-card border border-border bg-card p-4">
              <summary className="cursor-pointer font-semibold">{s('card.edit')}</summary>
              <EntryEditForm
                labels={{
                  save: s('card.save'),
                  errors: Object.fromEntries(['invalid_input', 'forbidden', 'stale_session', 'not_found', 'conflict'].map((code) => [code, s(`errors.${code}`)])),
                  fallback: s('errors.not_found'),
                  reload: s('card.openFresh'),
                  reloadHref: deskHref(desk, {}, `/agent/code-knowledge/${encodeURIComponent(card.key)}`),
                }}
              >
                {versioned}
                <p className="text-sm text-secondary-foreground">{s('card.editHint', { example: '{product}' })}</p>
                {CODE_TEMPLATE_LOCALES.map((locale) => (
                  <div key={locale} className="flex flex-col gap-1">
                    <Label htmlFor={`code-template-${locale}`}>{s('card.templateFor', { locale: locale.toUpperCase() })}</Label>
                    <Input id={`code-template-${locale}`} name={`template_${locale}`} maxLength={500} defaultValue={card.templates.find((x) => x.locale === locale)?.template ?? ''} />
                  </div>
                ))}
                <div className="flex flex-col gap-1">
                  <Label htmlFor="code-conditions">{s('card.conditions')}</Label>
                  <Textarea id="code-conditions" name="conditions" rows={3} maxLength={2000} required defaultValue={card.conditions} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="code-cause">{s('card.userCause')}</Label>
                  <Textarea id="code-cause" name="userCause" rows={3} maxLength={2000} required defaultValue={card.userCause} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="code-check">{s('card.whatToCheck')}</Label>
                  <Textarea id="code-check" name="whatToCheck" rows={4} required aria-describedby="code-check-hint" defaultValue={card.whatToCheck.join('\n')} />
                  <p id="code-check-hint" className="text-xs text-secondary-foreground">
                    {s('card.whatToCheckHint')}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="code-kind">{s('columns.kind')}</Label>
                  <Select id="code-kind" name="kind" defaultValue={card.kind}>
                    {CODE_KINDS.map((kind) => (
                      <option key={kind} value={kind}>
                        {s(`kinds.${kind}`)}
                      </option>
                    ))}
                  </Select>
                </div>
              </EntryEditForm>
            </details>
          )}
        </div>
        {editable && (
          <aside className="flex min-w-0 flex-col gap-4 laptop:sticky laptop:top-20" aria-label={s('title')}>
            <Card>
              <CardContent className="flex flex-col gap-3 p-4">
                <SectionTitle size="sub">{s('desk.review')}</SectionTitle>
                {card.status !== 'rejected' && <p className="text-sm text-secondary-foreground">{s(`desk.help.${card.status}`)}</p>}
                {card.status !== 'approved' && (
                  <ApproveEntryForm action={approveEntryAction} label={s('card.approve')} hint={s('card.approveUnsaved')}>
                    {versioned}
                  </ApproveEntryForm>
                )}
                {card.status !== 'rejected' && (
                  // Отклонение спрашивает подтверждение (HDA1, часть Е, находка У3): причина внутри окна.
                  <ConfirmDialog
                    action={rejectEntryAction}
                    fields={{ key: card.key, version: card.version, context }}
                    tone="danger"
                    triggerVariant="secondary"
                    testId="code-entry-reject-open"
                    labels={{ open: s('card.reject'), title: s('card.rejectTitle'), text: s('card.rejectText'), confirm: s('card.reject'), cancel: s('card.cancel'), close: c('close') }}
                  >
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="code-reason">{s('card.reason')}</Label>
                      <Textarea id="code-reason" name="reason" rows={2} maxLength={500} />
                    </div>
                  </ConfirmDialog>
                )}
              </CardContent>
            </Card>
          </aside>
        )}
      </div>
      </EntryDraftProvider>
    </>
  );
}

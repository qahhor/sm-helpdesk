import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { isLocale, type Locale, LOCALES } from '@/i18n/locales';
import { Link } from '@/i18n/navigation';
import { localizedTitle } from '@/i18n/page-metadata';
import { apiDocsPage, type ApiSpecInfo, apiChangeText } from '@/modules/hdk/api/api-docs';
import { KB_LEVEL_MAX, KB_LEVELS, SPACE_CODE_PATTERN } from '@/modules/hdk/api/constants';
import { canEditReleases } from '@/modules/hdk/api/release-editor';
import { listEditorReleases } from '@/modules/hdk/api/release-list';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { Checkbox } from '@/ui/components/checkbox';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { SectionTitle } from '@/ui/components/typography';
import { ApiVerb } from '@/ui/reader/ApiNav';
import { decideApiAction, publishApiAction, releaseApiAction, submitApiAction } from './actions';
import { UploadForm } from './UploadForm';

export const generateMetadata = localizedTitle('agent.kb.apiDocs.title');

// Документация API базы (план HDK3, часть В): загрузить спецификацию, посмотреть, что изменится, согласовать и
// опубликовать всю версию сразу. На экране всегда один следующий шаг. Видит сотрудник с уровнем рецензента (3), остальным
// "не найдено"; загружает и публикует управляющий базой (5).

const DONE = new Set(['uploaded', 'unchanged', 'submitted', 'approved', 'returned', 'published', 'released', 'releasedNone']);
const ERRORS = new Set(['file', 'size', 'operations', 'duplicate', 'locale', 'conflict', 'forbidden', 'invalid_input', 'domain', 'findings', 'not_ready', 'reviewer_not_allowed', 'review', 'four_eyes', 'public', 'next_reviewer', 'customer_data', 'no_open_comments', 'open_comments']);
/** Строк изменений и страниц без раскрытия. */
const SHOWN = 30;

type Query = { done?: string; error?: string; article?: string; domain?: string; count?: string };

export default async function KbApiDocsPage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<Query> }) {
  const staff = await requireStaffActor();
  const { code } = await params;
  if (!SPACE_CODE_PATTERN.test(code)) notFound();
  const data = await apiDocsPage(staff, { code });
  if (!data) notFound();
  const query = await searchParams;
  const a = await getTranslations('agent.kb.apiDocs');
  const t = await getTranslations('agent');
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  const d = await getDates();
  const manager = data.level === KB_LEVEL_MAX;
  const { draft, published } = data;
  const article = query.article && /^\d{1,12}$/.test(query.article) ? query.article : null;
  const releases = published && canEditReleases(staff) ? (await listEditorReleases(staff, { state: 'draft' })).items : [];
  const specLine = (spec: ApiSpecInfo) => a('specLine', { version: spec.version, methods: a('methods', { count: spec.operationCount }), file: spec.fileName });

  const notice = query.done && DONE.has(query.done) ? (
    <Alert tone="success">{a(`done.${query.done as 'released'}`, { count: Number(query.count) || 0 })}</Alert>
  ) : query.error && ERRORS.has(query.error) ? (
    <Alert tone="danger">
      {a(`errors.${query.error as 'domain'}`, { domain: (query.domain ?? '').slice(0, 100) })}{' '}
      {article && <Link href={`/agent/solutions/${article}`} className="font-semibold underline">{a('openArticle', { number: article })}</Link>}
    </Alert>
  ) : null;

  return (
    <>
      <PageHeader
        title={a('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('kb.spaces.title'), href: '/agent/kb/spaces' }, { label: data.name[locale] ?? data.name.ru ?? data.code, ...(manager ? { href: `/agent/kb/spaces/${data.code}` } : {}) }, { label: a('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex max-w-prose flex-col gap-6" data-testid="kb-api-docs" data-stage={draft?.stage ?? 'none'}>
        {notice && <FocusNotice key={randomUUID()} className="scroll-mt-header" dropParams={query.error === 'findings' ? [] : ['done', 'error', 'article', 'domain', 'count']}>{notice}</FocusNotice>}

        <Card>
          <CardContent className="flex flex-col gap-2 pt-6">
            <SectionTitle>{a('current')}</SectionTitle>
            {published ? (
              <>
                <p className="wrap-anywhere">{specLine(published)}</p>
                <p className="text-sm text-secondary-foreground">{a('publishedOn', { date: d.dateTime(published.publishedOn!) })}</p>
              </>
            ) : <p className="text-secondary-foreground">{a('none')}</p>}
          </CardContent>
        </Card>

        {draft && (
          <Card data-testid="api-draft">
            <CardContent className="flex flex-col gap-4 pt-6">
              <div className="flex flex-wrap items-center gap-3">
                <SectionTitle>{a('draft')}</SectionTitle>
                <StatusLabel tone={draft.stage === 'approved' ? 'green' : draft.stage === 'in_review' ? 'orange' : 'gray'}>{a(`stage.${draft.stage}`)}</StatusLabel>
              </div>
              <p className="wrap-anywhere">{specLine(draft)}</p>
              <p className="text-sm text-secondary-foreground">
                {a('summary', { updated: draft.pages.length, unchanged: draft.unchanged, removed: draft.removed.length })}
              </p>
              {draft.notes.length > 0 && (
                <Alert tone="info" live={false}>
                  <span className="font-semibold">{a('notes')}</span>
                  <ul className="list-inside list-disc">{draft.notes.map((note) => <li key={note} className="wrap-anywhere">{note}</li>)}</ul>
                </Alert>
              )}
              {draft.changes.length > 0 && (
                <details open={draft.changes.length <= SHOWN}>
                  <summary className="min-h-control cursor-pointer content-center font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{a('changes', { count: draft.changes.length })}</summary>
                  <ul className="flex flex-col gap-1 text-sm" data-testid="api-changes">
                    {draft.changes.map((change) => <li key={`${change.key}${change.change}`} className="wrap-anywhere">{apiChangeText(change, locale)}</li>)}
                  </ul>
                </details>
              )}
              {draft.pages.length > 0 && (
                <details>
                  <summary className="min-h-control cursor-pointer content-center font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">{a('pages', { count: draft.pages.length })}</summary>
                  <ul className="flex flex-col">
                    {draft.pages.map((item) => (
                      <li key={item.number}>
                        <Link href={`/agent/solutions/${item.number}/preview`} className="flex min-h-control items-center gap-2 text-link underline-offset-2 hover:underline">
                          <ApiVerb operation={item.operation} />
                          <span className="min-w-0 wrap-anywhere">{item.title}</span>
                        </Link>
                      </li>
                    ))}
                  </ul>
                </details>
              )}

              {draft.mine ? (
                <form action={decideApiAction} className="flex flex-col gap-3 border-t border-border pt-4" data-testid="api-decide">
                  <input type="hidden" name="code" value={data.code} />
                  <p className="font-semibold">{a('decide.title')}</p>
                  {!draft.mine.last && <ReviewerSelect id="api-next" name="nextReviewerId" label={a('decide.next')} placeholder={a('choose')} people={draft.reviewers} required={false} />}
                  {draft.mine.needsCustomerData && (
                    <Label className="flex items-start gap-2"><Checkbox name="customerDataChecked" /><span>{a('decide.customerData')}</span></Label>
                  )}
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="api-note">{a('decide.note')}</Label>
                    <Textarea id="api-note" name="note" rows={3} maxLength={2000} />
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <SubmitButton name="decision" value="approve" variant="primary">{a('decide.approve')}</SubmitButton>
                    <SubmitButton name="decision" value="return" variant="secondary">{a('decide.return')}</SubmitButton>
                  </div>
                </form>
              ) : draft.stage === 'in_review' ? <p>{a('waiting')}</p> : null}

              {manager && draft.stage === 'draft' && !data.policy.selfPublish && draft.pages.length > 0 && (
                <form action={submitApiAction} className="flex flex-col gap-3 border-t border-border pt-4" data-testid="api-submit">
                  <input type="hidden" name="code" value={data.code} />
                  {draft.reviewers.length > 0 ? (
                    <>
                      <ReviewerSelect id="api-reviewer" name="reviewerId" label={a('reviewer')} placeholder={a('choose')} people={draft.reviewers} required />
                      <SubmitButton variant="primary" className="self-start">{a('submit')}</SubmitButton>
                    </>
                  ) : <Alert tone="info" live={false}>{a('noReviewers')}</Alert>}
                </form>
              )}
              {data.level >= KB_LEVELS.publisher && !data.policy.selfPublish && draft.isAuthor && draft.stage === 'approved' && <p>{a('otherPublishes')}</p>}
              {data.level >= KB_LEVELS.publisher && (draft.stage === 'approved' ? data.policy.selfPublish || !draft.isAuthor : draft.stage === 'draft' && data.policy.selfPublish) && (
                <form action={publishApiAction} className="flex flex-col gap-3 border-t border-border pt-4" data-testid="api-publish">
                  <input type="hidden" name="code" value={data.code} />
                  {/* Отметка появляется, только когда проверка текста что-то нашла. */}
                  {query.error === 'findings' && <Label className="flex items-start gap-2"><Checkbox name="confirmFindings" required /><span>{a('confirm')}</span></Label>}
                  <SubmitButton variant="primary" className="self-start">{a('publish')}</SubmitButton>
                </form>
              )}
            </CardContent>
          </Card>
        )}

        {manager && (
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <SectionTitle>{draft || published ? a('uploadNext') : a('uploadFirst')}</SectionTitle>
              {draft && <p className="text-sm text-secondary-foreground">{a('uploadReplaces')}</p>}
              <UploadForm code={data.code} locale={locale} labels={{ upload: a('upload'), hint: a('uploadHint'), start: a('start'), starting: a('starting') }}>
                {published ? <input type="hidden" name="locale" value={published.locale} /> : (
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="api-locale">{a('locale')}</Label>
                    <Select id="api-locale" name="locale" defaultValue={draft?.locale ?? locale} className="tablet:max-w-xs">
                      {LOCALES.map((value) => <option key={value} value={value}>{t(`kb.spaces.languages.${value}`)}</option>)}
                    </Select>
                  </div>
                )}
              </UploadForm>
            </CardContent>
          </Card>
        )}

        {releases.length > 0 && data.canRelease && (
          <Card>
            <CardContent className="flex flex-col gap-3 pt-6">
              <SectionTitle>{a('release.title')}</SectionTitle>
              <p className="text-sm text-secondary-foreground">{a('release.text')}</p>
              <form action={releaseApiAction} className="flex flex-wrap items-end gap-3">
                <input type="hidden" name="code" value={data.code} />
                <div className="flex flex-col gap-1">
                  <Label htmlFor="api-release">{a('release.label')}</Label>
                  <Select id="api-release" name="releaseId" required>{releases.map((release) => <option key={release.releaseId} value={release.releaseId}>{release.version}</option>)}</Select>
                </div>
                <SubmitButton variant="secondary">{a('release.add')}</SubmitButton>
              </form>
            </CardContent>
          </Card>
        )}

        {data.history.length > 0 && (
          <section aria-labelledby="api-history" className="flex flex-col gap-2">
            <SectionTitle id="api-history">{a('history')}</SectionTitle>
            <ul className="flex flex-col gap-1 text-sm">
              {data.history.map((spec) => <li key={spec.specId} className="wrap-anywhere">{specLine(spec)} · {d.dateTime(spec.publishedOn!)}</li>)}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

function ReviewerSelect({ id, name, label, placeholder, people, required }: { id: string; name: string; label: string; placeholder: string; people: readonly { userId: string; name: string }[]; required: boolean }) {
  return (
    <div className="flex flex-col gap-1">
      <Label htmlFor={id}>{label}</Label>
      <Select id={id} name={name} required={required} defaultValue="" className="tablet:max-w-xs">
        <option value="">{placeholder}</option>
        {people.map((person) => <option key={person.userId} value={person.userId}>{person.name}</option>)}
      </Select>
    </div>
  );
}

import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { cache } from 'react';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { LOCALES } from '@/i18n/locales';
import { DECLINE_REASON_MAX, IDEA_BODY_MAX, IDEA_TITLE_MAX, ideaRef, parseIdeaNumber, RELEASE_VERSION_MAX, tashkentDate } from '@/modules/hdi/api/constants';
import { DEV_TASK_REF_MAX, DEV_TASK_TITLE_MAX, DEV_TASK_URL_MAX, devTrackerMode } from '@/modules/hdw/api';
import { type ModerationSimilar, similarForModeration, staffIdeaCard } from '@/modules/hdi/api/staff';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { firstParam } from '@/lib/search-params';
import { Alert } from '@/ui/components/alert';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { StatusCounters } from '@/ui/components/StatusCounters';

import { Card, CardContent, CardHeader } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { InfoList } from '@/ui/components/InfoList';
import { RecordPage } from '@/ui/components/RecordPage';
import { SectionCard } from '@/ui/components/SectionCard';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { Textarea } from '@/ui/components/textarea';
import { IDEA_STATUS_TONE } from '../../../../idea-status';
import { StaffComments } from './StaffComments';
import { declineIdeaAction, editIdeaAction, mergeIdeaAction, publishIdeaAction, releaseIdeaAction, reviewTranslationAction, sendIdeaToDevelopmentAction } from '../actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Table, THead, Th, Tr, Td } from '@/ui/components/DataTable';

const readCard = cache(async (raw: string) => {
  const staff = await requireStaffActor();
  const number = parseIdeaNumber(raw);
  return number ? staffIdeaCard(staff, { number }) : null;
});

/** Заголовок вкладки "I-204 Заголовок" (HDI1, У8). */
export async function generateMetadata({ params }: { params: Promise<{ number: string }> }): Promise<Metadata> {
  const card = await readCard((await params).number);
  const t = await getTranslations();
  const original = card?.texts.find((text) => text.status === 'original');
  const title = card ? `${ideaRef(card.number)} ${original?.title ?? ''}`.trim() : t('agent.ideas.title');
  return { title: `${title} | ${t('common.appName')}` };
}

// Карточка идеи на рабочем месте (ТЗ FR-IDEA-03, 13, 15; план M7, задача 6, решения 5, 6, 9, 11, 24). Тексты клиента
// (заголовок, описание, переводы) выводятся только текстовыми узлами с сохранением переносов: ни разметки, ни
// нажимаемых ссылок (решение 13). Организация автора видна всегда. Модерация, правка, переводы и разбивка голосов по
// организациям и категориям только у product и admin; имён голосовавших нет ни у кого. Выбранная идея передаётся в
// разработку тем же адаптером, что обращения, "Выпущена" ставится с версией и датой (задача 9, решение 18). Шаблон
// RecordPage (решение 0306): тексты, действия и комментарии слева, сведения и задача разработки справа.
// HDI1, часть Г: решения модератора рядом с названием ("Опубликовать", "Объединить", "Отклонить"); необратимые идут
// через подтверждение с числом получателей письма; правка текста раскрывается по кнопке; для объединения карточка
// предлагает похожие опубликованные идеи. Скрытие комментария тоже через подтверждение с причиной.

const ERRORS = [
  'forbidden',
  'invalid_input',
  'not_found',
  'bad_transition',
  'bad_merge_target',
  'findings_unchecked',
  'not_editable',
  'comments_closed',
  'rate_limited',
  'invalid_url',
  'already_linked',
  'task_closed',
  'task_not_found',
  'tracker_unavailable',
];

export default async function AgentIdeaPage({ params, searchParams }: { params: Promise<{ number: string }>; searchParams: Promise<{ status?: string; after?: string }> }) {
  const staff = await requireStaffActor();
  const card = await readCard((await params).number);
  if (!card) notFound();
  const t = await getTranslations('agent');
  const c = await getTranslations('common');
  const s = await getTranslations('agent.ideas');
  const ci = await getTranslations('client.ideas');
  const locale = await getLocale();
  const d = await getDates();
  const search = await searchParams;
  const status = firstParam(search.status) ?? '';
  const code = status.startsWith('error-') ? status.slice(6) : null;
  const modules = await listActiveModules(staff.actor, locale);
  const original = card.texts.find((text) => text.status === 'original');
  const translations = card.texts.filter((text) => text.status !== 'original');
  const missing = LOCALES.filter((l) => l !== original?.locale && !translations.some((text) => text.locale === l));
  const pending = card.status === 'pending_review';
  const blocking = card.blocking;
  const canMerge = card.canModerate && card.transitions.includes('merged');
  const canDecline = card.canModerate && card.transitions.includes('declined');
  const similar: ModerationSimilar[] = canMerge ? await similarForModeration(staff, { number: card.number }) : [];
  const ref = ideaRef(card.number);
  const recipients = { count: card.recipients };
  const trackerMode = devTrackerMode();
  // Дата выпуска по умолчанию: сегодня по Ташкенту.
  const today = tashkentDate(new Date());

  return (
    <RecordPage
      title={`${ideaRef(card.number)} ${original?.title ?? ''}`}
      breadcrumbs={[{ label: t('nav.groups.clients') }, { label: s('title'), href: '/agent/ideas' }, { label: ideaRef(card.number) }]}
      breadcrumbsLabel={t('breadcrumbs')}
      labels={
        <>
          <StatusLabel tone={IDEA_STATUS_TONE[card.status]}>{ci(`statuses.${card.status}`)}</StatusLabel>
          {card.findingsChecked && <StatusLabel tone="green">{s('findingsChecked')}</StatusLabel>}
        </>
      }
      notices={
        <>
          {code && <Alert tone="danger">{s(`errors.${ERRORS.includes(code) ? code : 'forbidden'}`)}</Alert>}
          {['published', 'declined', 'merged', 'edited', 'translation', 'comment_hidden', 'comment_published', 'replied', 'in_development', 'released'].includes(status) && (
            <Alert tone="success">{s(`done.${status}`)}</Alert>
          )}
          {card.findings.length > 0 && (
            <Alert tone={blocking.length > 0 && !card.findingsChecked ? 'danger' : 'info'}>
              <span className="flex flex-col gap-2">
                <span>{s('findings', { kinds: card.findings.map((kind) => ci(`new.findings.${kind}`)).join(', ') })}</span>
                {/* Отметка рядом с предупреждением, а отправляет её кнопка "Опубликовать" в шапке (атрибут form). */}
                {card.canModerate && card.transitions.includes('open') && blocking.length > 0 && !card.findingsChecked && (
                  <label className="flex min-h-11 items-center gap-2 text-sm text-foreground">
                    <input type="checkbox" name="findingsChecked" form="idea-publish" className="size-5 shrink-0 accent-primary" />
                    <span>{s('actions.findingsChecked')}</span>
                  </label>
                )}
              </span>
            </Alert>
          )}
        </>
      }
      action={
        card.canModerate && (card.transitions.includes('open') || canMerge || canDecline) ? (
          <div className="flex flex-wrap items-start gap-2 tablet:justify-end" data-testid="idea-moderation-actions">
            {card.transitions.includes('open') && (
              <form id="idea-publish" action={publishIdeaAction}>
                <input type="hidden" name="number" value={card.number} />
                <SubmitButton>{s('actions.publish')}</SubmitButton>
              </form>
            )}
            {canMerge && (
              <ConfirmDialog
                action={mergeIdeaAction}
                fields={{ number: String(card.number) }}
                tone="danger"
                triggerVariant="secondary"
                testId="idea-merge-open"
                labels={{
                  open: s('actions.merge'),
                  title: s('actions.mergeTitle', { ref }),
                  text: s('actions.mergeText', recipients),
                  confirm: s('actions.merge'),
                  cancel: s('actions.cancel'),
                  close: c('close'),
                }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor="merge-into">{s('actions.mergeInto')}</Label>
                  <Input id="merge-into" name="into" required placeholder="I-204" />
                </div>
              </ConfirmDialog>
            )}
            {canDecline && (
              <ConfirmDialog
                action={declineIdeaAction}
                fields={{ number: String(card.number) }}
                tone="danger"
                triggerVariant="secondary"
                testId="idea-decline-open"
                labels={{
                  open: s('actions.decline'),
                  title: s('actions.declineTitle', { ref }),
                  text: s('actions.declineText', recipients),
                  confirm: s('actions.decline'),
                  cancel: s('actions.cancel'),
                  close: c('close'),
                }}
              >
                <div className="flex flex-col gap-1">
                  <Label htmlFor="decline-reason">{s('actions.declineReason')}</Label>
                  <Textarea id="decline-reason" name="reason" required rows={3} maxLength={DECLINE_REASON_MAX} />
                </div>
              </ConfirmDialog>
            )}
          </div>
        ) : undefined
      }
      testId="agent-idea"
      asideLabel={s('info')}
      aside={
        <>
          <SectionCard title={s('info')}>
            <InfoList
              items={[
                { label: s('fields.author'), value: card.authorName },
                {
                  label: s('fields.org'),
                  value: (
                    <>
                      {card.orgName} {!card.showOrg && <span className="text-secondary-foreground">({s('fields.orgHidden')})</span>}
                    </>
                  ),
                },
                { label: s('fields.votes'), value: <span className="tabular-nums">{s('votesCell', { votes: card.voteCount, orgs: card.orgCount })}</span> },
                { label: s('fields.created'), value: d.dateTime(card.createdOn) },
                { label: s('fields.published'), value: card.publishedOn ? d.dateTime(card.publishedOn) : null },
                {
                  label: s('fields.mergedInto'),
                  value: card.mergedInto ? (
                    <Link href={`/agent/ideas/${card.mergedInto}`} className="text-link underline underline-offset-2">
                      {ideaRef(card.mergedInto)}
                    </Link>
                  ) : null,
                },
                { label: s('fields.declineReason'), value: card.declineReason ? <span className="whitespace-pre-wrap">{card.declineReason}</span> : null },
              ]}
            />
          </SectionCard>
          {card.devTask && (
            <SectionCard title={s('dev.title')}>
              <div className="flex flex-col gap-1 text-sm" data-testid="idea-dev-task">
                <p>
                  <a href={card.devTask.url} target="_blank" rel="noopener noreferrer nofollow" className="text-link underline underline-offset-2">
                    {card.devTask.externalId}
                  </a>
                  {card.devTask.title ? ` ${card.devTask.title}` : ''}
                </p>
                <p>
                  {s('dev.status')}: {t(`ticket.devTask.statuses.${card.devTask.status}`)}
                  {card.devTask.version ? ` · ${s('dev.version', { version: card.devTask.version })}` : ''}
                </p>
              </div>
            </SectionCard>
          )}
        </>
      }
    >
      <div className="grid grid-cols-1 gap-4">
        {original && (
          <Card>
            <CardHeader>
              <h2 className="text-lg font-semibold">{s('original', { locale: original.locale.toUpperCase() })}</h2>
            </CardHeader>
            <CardContent className="flex flex-col gap-2" lang={original.locale}>
              <p className="break-words font-semibold" data-testid="agent-idea-title">
                {original.title}
              </p>
              <p className="whitespace-pre-wrap break-words" data-testid="agent-idea-body">
                {original.body}
              </p>
            </CardContent>
          </Card>
        )}
        {translations.map((text) => (
          <Card key={text.locale}>
            <CardHeader>
              <h2 className="text-lg font-semibold">
                {s('translation', { locale: text.locale.toUpperCase() })} <StatusLabel tone={text.status === 'reviewed' ? 'green' : text.status === 'machine' ? 'blue' : 'danger'}>{s(`textStatuses.${text.status}`)}</StatusLabel>
              </h2>
            </CardHeader>
            <CardContent className="flex flex-col gap-2" lang={text.locale}>
              {card.canModerate && !pending && card.status !== 'declined' && card.status !== 'merged' ? (
                <form action={reviewTranslationAction} className="flex flex-col gap-2">
                  <input type="hidden" name="number" value={card.number} />
                  <input type="hidden" name="locale" value={text.locale} />
                  <Label htmlFor={`tr-title-${text.locale}`}>{s('fields.title')}</Label>
                  <Input id={`tr-title-${text.locale}`} name="title" required maxLength={IDEA_TITLE_MAX * 2} defaultValue={text.title} />
                  <Label htmlFor={`tr-body-${text.locale}`}>{s('fields.body')}</Label>
                  <Textarea id={`tr-body-${text.locale}`} name="body" required rows={6} maxLength={IDEA_BODY_MAX * 2} defaultValue={text.body} />
                  <SubmitButton variant="secondary" size="small" className="self-start">
                    {s('actions.reviewTranslation')}
                  </SubmitButton>
                </form>
              ) : (
                <>
                  <p className="break-words font-semibold">{text.title}</p>
                  <p className="whitespace-pre-wrap break-words">{text.body}</p>
                </>
              )}
            </CardContent>
          </Card>
        ))}
        {missing.length > 0 && !pending && <p className="text-sm text-secondary-foreground">{s('noTranslation', { locales: missing.map((l) => l.toUpperCase()).join(', ') })}</p>}
      </div>

      {card.attachments.length > 0 && (
        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">{s('images')}</h2>
          </CardHeader>
          <CardContent>
            <ul className="grid grid-cols-2 gap-2 tablet:grid-cols-3" data-testid="agent-idea-images">
              {card.attachments.map((file) => (
                <li key={file.attachmentId}>
                  {file.scanStatus === 'clean' ? (
                    <a
                      href={`/${locale}/agent/ideas/${card.number}/files/${file.attachmentId}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex flex-col gap-1 text-sm text-link underline-offset-2 hover:underline"
                    >
                      {/* eslint-disable-next-line @next/next/no-img-element -- файл отдаёт обработчик рабочего места после проверки доступа */}
                      <img src={`/${locale}/agent/ideas/${card.number}/files/${file.attachmentId}`} alt={file.fileName} loading="lazy" className="max-h-40 w-full rounded-control border border-border bg-card-soft object-contain" />
                      <span className="truncate">{file.fileName}</span>
                    </a>
                  ) : (
                    <span>
                      {file.fileName} ({s(`scan.${file.scanStatus}`)})
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}

      {pending && card.canModerate && original && (
        <details className="rounded-card bg-card p-4 shadow-hairline" data-testid="idea-edit">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">{s('actions.editOpen')}</summary>
          <form action={editIdeaAction} className="mt-3 flex flex-col gap-2">
            <input type="hidden" name="number" value={card.number} />
            <Label htmlFor="edit-title">{s('fields.title')}</Label>
            <Input id="edit-title" name="title" required maxLength={IDEA_TITLE_MAX} defaultValue={original.title} />
            <Label htmlFor="edit-body">{s('fields.body')}</Label>
            <Textarea id="edit-body" name="body" required rows={6} maxLength={IDEA_BODY_MAX} defaultValue={original.body} />
            <Label htmlFor="edit-module">{s('filters.module')}</Label>
            <Select id="edit-module" name="moduleId" defaultValue={card.moduleId ?? ''}>
              <option value="">{s('actions.moduleNone')}</option>
              {modules.map((m) => (
                <option key={m.moduleId} value={m.moduleId}>
                  {m.name}
                </option>
              ))}
            </Select>
            <SubmitButton variant="secondary" className="self-start">
              {s('actions.edit')}
            </SubmitButton>
          </form>
        </details>
      )}

      {canMerge && (
        <SectionCard title={s('similar.title')}>
          <div className="flex flex-col gap-2" data-testid="idea-similar">
            <p className="text-sm text-secondary-foreground">{s('similar.intro')}</p>
            {similar.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{s('similar.empty')}</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {similar.map((item) => (
                  <li key={item.number} data-similar={item.number} className="flex flex-col gap-2 rounded-card border border-border p-3 tablet:flex-row tablet:items-center tablet:justify-between">
                    <span className="flex min-w-0 flex-col gap-1">
                      <Link href={`/agent/ideas/${item.number}`} className="break-words font-semibold text-link underline-offset-2 hover:underline" lang={item.locale}>
                        {ideaRef(item.number)} {item.title}
                      </Link>
                      <span className="flex flex-wrap items-center gap-2 text-sm text-secondary-foreground">
                        <StatusLabel tone={IDEA_STATUS_TONE[item.status]}>{ci(`statuses.${item.status}`)}</StatusLabel>
                        <span className="tabular-nums">{s('votesCell', { votes: item.voteCount, orgs: item.orgCount })}</span>
                      </span>
                    </span>
                    <ConfirmDialog
                      action={mergeIdeaAction}
                      fields={{ number: String(card.number), into: String(item.number) }}
                      tone="danger"
                      triggerVariant="secondary"
                      size="small"
                      labels={{
                        open: s('similar.merge', { ref: ideaRef(item.number) }),
                        title: s('actions.mergeIntoTitle', { ref, into: ideaRef(item.number) }),
                        text: s('actions.mergeText', recipients),
                        confirm: s('actions.merge'),
                        cancel: s('actions.cancel'),
                        close: c('close'),
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>
        </SectionCard>
      )}

      {card.breakdown && (
        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">{s('breakdown.title')}</h2>
            <p className="text-sm text-secondary-foreground">{s('breakdown.intro')}</p>
          </CardHeader>
          <CardContent className="flex flex-col gap-3 overflow-x-auto">
            <div data-testid="breakdown-categories">
              <StatusCounters
                label={s('breakdown.categoriesLabel')}
                items={[
                  ...(['A', 'B', 'C', 'D'] as const).map((cat) => ({ key: cat, label: s('breakdown.categoryName', { category: cat }), count: card.breakdown?.categories[cat] ?? 0 })),
                  { key: 'none', label: s('breakdown.none'), count: card.breakdown.categories.none },
                ]}
              />
            </div>
            {card.breakdown.orgs.length > 0 && (
              <Table data-testid="breakdown-orgs">
                <THead>
                  <tr>
                    <Th>
                      {s('breakdown.org')}
                    </Th>
                    <Th>
                      {s('breakdown.category')}
                    </Th>
                    <Th>
                      {s('breakdown.votes')}
                    </Th>
                  </tr>
                </THead>
                <tbody>
                  {card.breakdown.orgs.map((row) => (
                    <Tr key={row.orgId}>
                      <th scope="row" className="h-row px-3 py-2 text-start align-middle font-normal">
                        {row.name}
                      </th>
                      <Td>{row.category ?? s('breakdown.none')}</Td>
                      <Td className="tabular-nums">{row.votes}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
            {card.breakdown.more && <p className="text-sm text-secondary-foreground">{s('breakdown.more', card.breakdown.more)}</p>}
          </CardContent>
        </Card>
      )}

      {card.canModerate && ((card.status === 'selected' && !card.devTask) || card.transitions.includes('released')) && (
        <Card>
          <CardHeader>
            <h2 className="text-lg font-semibold">{s('dev.title')}</h2>
          </CardHeader>
          <CardContent className="flex flex-col gap-6">
            {card.status === 'selected' && !card.devTask && (
              <form action={sendIdeaToDevelopmentAction} className="flex flex-col gap-2" data-testid="idea-send-dev">
                <input type="hidden" name="number" value={card.number} />
                <p className="font-semibold">{s('dev.send')}</p>
                {trackerMode === 'manual' ? (
                  <>
                    <Label htmlFor="dev-ref">{s('dev.ref')}</Label>
                    <Input id="dev-ref" name="externalId" required maxLength={DEV_TASK_REF_MAX} placeholder="DEV-501" />
                    <Label htmlFor="dev-url">{s('dev.url')}</Label>
                    <Input id="dev-url" name="url" type="url" required maxLength={DEV_TASK_URL_MAX} placeholder="https://" />
                    <Label htmlFor="dev-title">{s('dev.taskTitle')}</Label>
                    <Input id="dev-title" name="title" required maxLength={DEV_TASK_TITLE_MAX} defaultValue={original?.title.slice(0, DEV_TASK_TITLE_MAX) ?? ''} />
                  </>
                ) : (
                  <>
                    <p className="text-sm text-secondary-foreground">{s('dev.apiHint')}</p>
                    <Label htmlFor="dev-ref">{s('dev.refOptional')}</Label>
                    <Input id="dev-ref" name="externalId" maxLength={DEV_TASK_REF_MAX} />
                  </>
                )}
                <SubmitButton className="self-start">
                  {s('dev.submit')}
                </SubmitButton>
              </form>
            )}
            {card.transitions.includes('released') && (
              <form action={releaseIdeaAction} className="flex flex-col gap-2" data-testid="idea-release">
                <input type="hidden" name="number" value={card.number} />
                <p className="font-semibold">{s('dev.release')}</p>
                <Label htmlFor="release-version">{s('dev.releaseVersion')}</Label>
                <Input id="release-version" name="version" required maxLength={RELEASE_VERSION_MAX} defaultValue={card.devTask?.version ?? ''} />
                <Label htmlFor="release-date">{s('dev.releaseDate')}</Label>
                <Input id="release-date" name="releasedOn" type="date" required defaultValue={today} />
                <SubmitButton className="self-start">
                  {s('dev.releaseSubmit')}
                </SubmitButton>
              </form>
            )}
          </CardContent>
        </Card>
      )}

      <StaffComments
        actor={staff.actor}
        number={card.number}
        after={firstParam(search.after)}
        canModerate={card.canModerate}
        canReply={card.status !== 'pending_review' && card.status !== 'declined' && card.status !== 'merged'}
      />
    </RecordPage>
  );
}

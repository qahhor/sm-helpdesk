import { ArrowLeft, Lightbulb, Paperclip } from 'lucide-react';
import { boardFilters, type BoardSearch } from '../board-path';
import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { IDEA_BODY_MAX, IDEA_FILES_MAX, IDEA_TITLE_MAX, ideaRef, parseIdeaNumber } from '@/modules/hdi/api/constants';
import { voteMode } from '@/modules/hdi/api/settings';
import { listActiveModules } from '@/modules/hdr/api';
import { requireClientActor } from '@/modules/hdu/api';
import { Link } from '@/i18n/navigation';
import { Alert } from '@/ui/components/alert';
import { Label } from '@/ui/components/label';
import { buttonVariants } from '@/ui/components/button-variants';
import { Button } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { DraftCleaner } from '@/ui/components/draft-cleaner';
import { NewIdeaForm } from './NewIdeaForm';
import { PageTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('client.ideas.new.title');

// Новая идея (ТЗ 8.3, FR-IDEA-01, FR-TK-01; план M7, задача 2). После отправки та же страница с ?sent=<номер>
// показывает "Идея отправлена на проверку" и удаляет черновик формы, если ушёл именно он.
export default async function NewIdeaPage({ searchParams }: { searchParams: Promise<BoardSearch & { sent?: string }> }) {
  const client = await requireClientActor();
  const locale = await getLocale();
  const t = await getTranslations('client.ideas');
  const sent = parseIdeaNumber(String((await searchParams).sent ?? ''));
  if (sent) {
    return (
      <>
        <PageTitle>{t('new.sentTitle')}</PageTitle>
        <DraftCleaner userId={client.actor.userId} scopes={['new-idea']} />
        <Card className="flex flex-col gap-3 p-4">
          <Alert tone="success">{t('new.sentText', { ref: ideaRef(sent) })}</Alert>
          <div className="flex flex-col gap-3 tablet:flex-row">
            <Button asChild>
              <Link href={`/ideas/${sent}`}>{t('new.sentOpen')}</Link>
            </Button>
            <Button asChild variant="secondary">
              <Link href="/ideas">{t('new.sentBoard')}</Link>
            </Button>
          </div>
        </Card>
      </>
    );
  }
  const { q, moduleId } = boardFilters(await searchParams);
  const [modules, mode] = await Promise.all([listActiveModules(client.actor, locale), voteMode()]);
  const tf = await getTranslations('client.tickets');
  return (
    <div data-wide className="flex flex-col gap-4">
      <Link href="/ideas" className="inline-flex min-h-control items-center gap-2 self-start text-sm text-link underline-offset-2 hover:underline">
        <ArrowLeft className="size-4" aria-hidden />{t('new.back')}
      </Link>
      <div className="flex items-center gap-3">
        <span className="inline-flex size-section-head-icon shrink-0 items-center justify-center rounded-card bg-selected text-link"><Lightbulb className="size-6" aria-hidden /></span>
        <PageTitle>{t('new.title')}</PageTitle>
      </div>
      <NewIdeaForm
        privacy={(
          <div className="flex items-start gap-2">
            {/* Флажок и подпись вместе дают цель нажатия 44 px (проверка интерфейса, U11). */}
            <input id="idea-show-org" type="checkbox" name="showOrg" className="mt-3 size-5 shrink-0 accent-primary" aria-describedby="idea-show-org-hint" />
            <div className="flex flex-col gap-1">
              <Label htmlFor="idea-show-org" className="flex min-h-11 items-center">
                {t('new.showOrg')}
              </Label>
              <p id="idea-show-org-hint" className="text-sm text-muted-foreground">
                {t('new.showOrgHint')}
              </p>
            </div>
          </div>
        )}
        review={(
          <section className="flex flex-col gap-2 rounded-card bg-selected p-4 text-selected-foreground tablet:p-5">
            <h2 className="font-semibold">{t('new.review')}</h2>
            <p className="text-sm leading-relaxed">{t('new.moderation')}</p>
          </section>
        )}
        attach={(
          <span className="flex flex-col gap-2 rounded-control border border-dashed border-input p-3">
            <span className={buttonVariants({ variant: 'secondary', className: 'self-start' })}>
              <Paperclip className="size-4" aria-hidden />{t('new.files.add')}
            </span>
            <span className="text-sm text-muted-foreground">{t('new.files.hint')}</span>
          </span>
        )}
        similarHint={(
          <section className="flex flex-col gap-3 rounded-card bg-card p-4 shadow-hairline tablet:p-5">
            <h2 className="font-semibold">{t('similar.title')}</h2>
            <p className="text-sm leading-relaxed text-secondary-foreground">{t('similar.hint')}</p>
          </section>
        )}
        initialTitle={q.slice(0, IDEA_TITLE_MAX)}
        initialModule={modules.find((m) => m.moduleId === moduleId)?.moduleId ?? ''}
        userId={client.actor.userId}
        locale={locale}
        modules={modules.map((m) => ({ value: m.moduleId, label: m.name }))}
        accept=".png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp"
        maxFiles={IDEA_FILES_MAX}
        titleMax={IDEA_TITLE_MAX}
        bodyMax={IDEA_BODY_MAX}
        labels={{
          title: t('new.titleLabel'),
          restored: tf('page.restored'),
          example: t('new.example'),
          pending: t('new.pending'),
          fixFiles: t('new.fixFiles'),
          titleHint: t('new.titleHint'),
          body: t('new.body'),
          bodyHint: t('new.bodyHint'),
          module: t('new.module'),
          moduleNone: t('new.moduleNone'),
          submit: t('new.submit'),
          sendAnyway: t('new.sendAnyway'),
          findingsTitle: t('new.findingsTitle'),
          findings: Object.fromEntries(['phone', 'email', 'inn', 'pinfl', 'digits', 'server', 'internal'].map((kind) => [kind, t(`new.findings.${kind}`)])),
          busy: tf('files.busy'),
          similar: {
            title: t('similar.title'),
            perOrg: mode === 'per_org',
            empty: t('similar.empty'),
            loading: t('similar.loading'),
            failed: t('similar.failed'),
            withdraw: t('board.withdraw'),
            statuses: t.raw('statuses') as Record<string, string>,
            votes: t.raw('similar.votes') as string,
            vote: t('similar.vote'),
            voted: t('similar.voted'),
            machine: t('machine'),
            error: t('similar.error'),
          },
          errors: Object.fromEntries(['invalid_input', 'rate_limited', 'not_found', 'forbidden'].map((code) => [code, t(`errors.${code}`)])),
          files: {
            add: t('new.files.add'),
            hint: t('new.files.hint'),
            remove: tf.raw('files.remove') as string,
            uploading: tf.raw('files.uploading') as string,
            ready: tf('files.ready'),
            failed: tf('files.failed'),
            errors: Object.fromEntries(['too_many_files', 'file_not_allowed', 'file_too_large', 'rate_limited', 'upload'].map((code) => [code, t(`new.files.errors.${code}`)])),
          },
        }}
      />
    </div>
  );
}

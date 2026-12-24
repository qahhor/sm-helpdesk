import { BookMarked, ChevronDown, LibraryBig, Link2 } from 'lucide-react';
import { localizedTitle } from '@/i18n/page-metadata';
import { contactsEnabled } from '@/modules/hdt/api/contacts';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { listRegulations, publishedChecklists, type RegulationBinding } from '@/modules/hdk/api/regulations';
import { canKeepPlaybooks, listActiveModules, listPlaybooks } from '@/modules/hdr/api';
import { TICKET_TYPES } from '@/modules/hdt/api';
import { namesOf, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { GuideLibrary, type GuideLabels } from './GuideLibrary';
import { combineGuides } from './catalog';
import { bindRegulationAction } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { SectionTitle } from '@/ui/components/typography';

export const generateMetadata = localizedTitle('agent.playbooks.title');

// Памятки первой линии (FR-LINE-10) и регламенты поддержки (веха K4, поток Г, задача 11; KB-54; решение 0237).
// Памятки этапа 1 переносятся в черновики регламентов во "Внутреннем" (hub kb:playbooks-transfer) и здесь только
// читаются: у каждой ссылка на её регламент. Пока регламент не опубликован, окно передачи показывает памятку. Таблица
// памяток остаётся до следующего выпуска (откат на один выпуск, решение 0228). Привязку регламента к модулю и типу
// обращения меняет сотрудник с уровнем 4 в пространстве регламента: проверяет модуль знаний и политика базы.

const ERRORS = ['forbidden', 'invalid_input', 'not_found'] as const;

export default async function PlaybooksPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string }> }) {
  const staff = await requireStaffActor();
  const t = await getTranslations('agent');
  const d = await getDates();
  const { done, error } = await searchParams;
  const locale = await getLocale();
  const [list, modules, regulations, published] = await Promise.all([
    listPlaybooks(staff), listActiveModules(staff.actor, locale), listRegulations(staff), publishedChecklists(staff, locale),
  ]);
  const owners = await namesOf(staff.actor, list.map((p) => p.ownerId));
  // Форма привязки видна тем, кто ведёт памятки, в том числе руководителю линии (решение 0542); саму привязку
  // проверяет уровень 4 в пространстве регламента.
  const canBind = canKeepPlaybooks({ staffRole: staff.actor.staffRole, isLead: staff.isLead });
  const names = {
    modules: Object.fromEntries(modules.map((module) => [module.moduleId, module.name])),
    types: Object.fromEntries(TICKET_TYPES.map((type) => [type, t(`ticket.types.${type}`)])),
    general: t('playbooks.workspace.general'),
    missing: t('playbooks.workspace.archived'),
  };
  const moduleName = (id: string | null) => id ? names.modules[id] ?? names.missing : names.general;
  const guides = combineGuides(
    list.map((book) => ({
      bookId: book.playbookId, moduleId: book.moduleId, type: book.type, items: book.items,
      owner: t('playbooks.owner', { name: owners.get(book.ownerId) ?? '', time: d.date(book.updatedOn) }),
    })),
    [...regulations, ...published], names,
  ).sort((a, b) => Number(!!a.moduleId) - Number(!!b.moduleId) || a.name.localeCompare(b.name, locale));
  const errorCode = ERRORS.find((code) => code === error);
  const regulationLink = (r: RegulationBinding) => (
    <span className="inline-flex flex-wrap items-center gap-2">
      <Link href={`/agent/solutions/${r.number}`} className="break-words text-link underline-offset-2 hover:underline">
        {r.title || `#${r.number}`}
      </Link>
      <StatusLabel tone={r.published ? 'green' : 'gray'}>{t(`playbooks.states.${r.published ? 'published' : 'draft'}`)}</StatusLabel>
    </span>
  );

  return (
    <>
      <PageHeader
        action={['admin','care'].includes(staff.actor.staffRole) && await contactsEnabled() && <Link href="/agent/contacts?view=library" className={buttonVariants({ variant: 'secondary' })}><LibraryBig className="size-4" aria-hidden />{t('ccw.library')}</Link>}
        title={t('playbooks.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('playbooks.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex min-w-0 max-w-7xl flex-col gap-4">
        {done === 'bound' && <Alert tone="success">{t('playbooks.bound')}</Alert>}
        {errorCode && <Alert tone="danger">{t(`playbooks.bindErrors.${errorCode}`)}</Alert>}
        {guides.length ? (
          <GuideLibrary guides={guides} labels={t.raw('playbooks.workspace') as GuideLabels} />
        ) : (
          <Card><EmptyState title={t('playbooks.emptyTitle')} text={t('playbooks.emptyText')} /></Card>
        )}
        {regulations.length > 0 && (
          <Card className="p-4">
            <details className="group">
              <summary className="flex min-h-control cursor-pointer list-none items-center gap-2 rounded-control font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <BookMarked aria-hidden className="size-5 shrink-0 text-link" />
                {t('playbooks.regulationsTitle')} · {regulations.length}
                <ChevronDown aria-hidden className="ms-auto size-4 shrink-0 group-open:rotate-180" />
              </summary>
              <ul className="mt-2 flex flex-col divide-y divide-border text-sm" data-testid="regulations">
                {regulations.map((r) => (
                  <li key={`${r.moduleId ?? ''}-${r.type}`} className="flex flex-wrap items-center justify-between gap-2 py-3 wrap-anywhere">
                    <span className="font-medium">{moduleName(r.moduleId)} / {t(`ticket.types.${r.type}`)}</span>
                    {regulationLink(r)}
                  </li>
                ))}
              </ul>
            </details>
          </Card>
        )}
        {canBind && (
          <Card>
            <CardContent className="pt-4">
              <form action={bindRegulationAction} className="flex flex-col gap-3">
                <SectionTitle className="flex items-center gap-2"><Link2 className="size-5 shrink-0 text-link" aria-hidden />{t('playbooks.bindTitle')}</SectionTitle>
                <p className="text-sm text-secondary-foreground">{t('playbooks.bindHint')}</p>
                <div className="grid min-w-0 gap-3 tablet:grid-cols-3">
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="regulation-number">{t('playbooks.articleNumber')}</Label>
                    <Input id="regulation-number" name="number" inputMode="numeric" pattern="[0-9]{1,12}" required />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="regulation-module">{t('playbooks.module')}</Label>
                    <Select id="regulation-module" name="moduleId" defaultValue="">
                      <option value="">{t('playbooks.anyModule')}</option>
                      {modules.map((m) => (
                        <option key={m.moduleId} value={m.moduleId}>
                          {m.name}
                        </option>
                      ))}
                    </Select>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="regulation-type">{t('playbooks.type')}</Label>
                    <Select id="regulation-type" name="type" defaultValue="bug">
                      {TICKET_TYPES.map((type) => (
                        <option key={type} value={type}>
                          {t(`ticket.types.${type}`)}
                        </option>
                      ))}
                    </Select>
                  </div>
                </div>
                <SubmitButton className="self-end">
                  {t('playbooks.bind')}
                </SubmitButton>
              </form>
            </CardContent>
          </Card>
        )}
      </div>
    </>
  );
}

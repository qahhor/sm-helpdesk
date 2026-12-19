import { localizedTitle } from '@/i18n/page-metadata';
import { contactsEnabled } from '@/modules/hdt/api/contacts';
import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { Link } from '@/i18n/navigation';
import { listRegulations, type RegulationBinding } from '@/modules/hdk/api/regulations';
import { canKeepPlaybooks, listActiveModules, listPlaybooks } from '@/modules/hdr/api';
import { TICKET_TYPES } from '@/modules/hdt/api';
import { namesOf, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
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
  const [list, modules, regulations] = await Promise.all([listPlaybooks(staff), listActiveModules(staff.actor, await getLocale()), listRegulations(staff)]);
  const owners = await namesOf(staff.actor, list.map((p) => p.ownerId));
  // Форма привязки видна тем, кто ведёт памятки, в том числе руководителю линии (решение 0542); саму привязку
  // проверяет уровень 4 в пространстве регламента.
  const canBind = canKeepPlaybooks({ staffRole: staff.actor.staffRole, isLead: staff.isLead });
  const moduleName = (id: string | null) => (id ? (modules.find((m) => m.moduleId === id)?.name ?? '') : t('playbooks.anyModule'));
  const byPlaybook = new Map(regulations.flatMap((r) => (r.sourcePlaybookId ? [[r.sourcePlaybookId, r] as const] : [])));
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
        action={['admin','care'].includes(staff.actor.staffRole) && await contactsEnabled() && <Link href="/agent/contacts?view=library" className="text-link">{t('ccw.library')}</Link>}
        title={t('playbooks.title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('playbooks.title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex max-w-3xl flex-col gap-4">
        {done === 'bound' && <Alert tone="success">{t('playbooks.bound')}</Alert>}
        {errorCode && <Alert tone="danger">{t(`playbooks.bindErrors.${errorCode}`)}</Alert>}
        <p className="text-secondary-foreground">{t('playbooks.intro')}</p>
        {list.length === 0 ? (
          <Card>
            <EmptyState title={t('playbooks.emptyTitle')} text={t('playbooks.emptyText')} />
          </Card>
        ) : (
          list.map((playbook) => {
            const regulation = byPlaybook.get(playbook.playbookId);
            return (
              <Card key={playbook.playbookId} id={`playbook-${playbook.playbookId}`} className="scroll-mt-20 target:ring-2 target:ring-ring" data-playbook={playbook.playbookId}>
                <CardContent className="flex flex-col gap-2 pt-6">
                  <SectionTitle size="sub">
                    {moduleName(playbook.moduleId)} / {t(`ticket.types.${playbook.type}`)}
                  </SectionTitle>
                  <ul className="list-disc ps-5 text-sm">
                    {/* Ключ по номеру пункта: два одинаковых пункта не путают перерисовку (план HDR1, Д). */}
                    {playbook.items.map((item, index) => (
                      <li key={index}>{item}</li>
                    ))}
                  </ul>
                  <p className="text-xs text-muted-foreground">
                    {t('playbooks.owner', { name: owners.get(playbook.ownerId) ?? '', time: d.date(playbook.updatedOn) })}
                  </p>
                  {regulation ? (
                    <p className="flex flex-wrap items-center gap-2 text-sm">
                      <span>{t('playbooks.transferred')}</span>
                      {regulationLink(regulation)}
                    </p>
                  ) : (
                    <p className="text-sm text-secondary-foreground">{t('playbooks.notTransferred')}</p>
                  )}
                </CardContent>
              </Card>
            );
          })
        )}
        <Card>
          <CardContent className="flex flex-col gap-3 pt-6">
            <SectionTitle>{t('playbooks.regulationsTitle')}</SectionTitle>
            {regulations.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{t('playbooks.regulationsEmpty')}</p>
            ) : (
              <ul className="flex flex-col gap-2 text-sm" data-testid="regulations">
                {regulations.map((r) => (
                  <li key={`${r.moduleId ?? ''}-${r.type}`} className="flex flex-col gap-1">
                    <span className="font-medium">
                      {moduleName(r.moduleId)} / {t(`ticket.types.${r.type}`)}
                    </span>
                    {regulationLink(r)}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
        {canBind && (
          <Card>
            <CardContent className="pt-6">
              <form action={bindRegulationAction} className="flex flex-col gap-3">
                <SectionTitle>{t('playbooks.bindTitle')}</SectionTitle>
                <p className="text-sm text-secondary-foreground">{t('playbooks.bindHint')}</p>
                <div className="grid gap-3 tablet:grid-cols-3">
                  <div className="flex flex-col gap-1">
                    <Label htmlFor="regulation-number">{t('playbooks.articleNumber')}</Label>
                    <Input id="regulation-number" name="number" inputMode="numeric" pattern="[0-9]{1,12}" required />
                  </div>
                  <div className="flex flex-col gap-1">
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
                  <div className="flex flex-col gap-1">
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

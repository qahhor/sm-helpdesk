import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { LOCALES } from '@/i18n/locales';
import { KB_LEVEL_MAX, KB_LEVELS, TEMPLATE_NAME_MAX, TEMPLATE_TYPES } from '@/modules/hdk/api/constants';
import { myLevels } from '@/modules/hdk/api/spaces';
import { listTemplates } from '@/modules/hdk/api/templates';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card, CardContent } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { Select } from '@/ui/components/select';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { createTemplateAction } from './actions';

export const generateMetadata = localizedTitle('agent.kb.templates.title');

// Шаблоны статей (веха K1, задача 5; KB-31, UX-W-12; решение 0205). Видит сотрудник с уровнем 1 хотя бы в одном
// пространстве (шаблоны общие), остальным "не найдено". Создаёт и правит управляющий (уровень 5 хотя бы в одном
// пространстве). Шаблон по умолчанию у каждого вида и языка свой, его можно править, но нельзя удалить.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);

export default async function KbTemplatesPage({ searchParams }: { searchParams: Promise<{ error?: string; done?: string }> }) {
  const staff = await requireStaffActor();
  const levels = Object.values(await myLevels(staff));
  if (!levels.some((level) => level >= KB_LEVELS.reader)) notFound();
  const manager = levels.some((level) => level >= KB_LEVEL_MAX);
  const templates = await listTemplates(staff);
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb');
  const m = await getTranslations('agent.kb.templates');
  const s = await getTranslations('agent.solutions');
  const { error, done } = await searchParams;

  return (
    <>
      <PageHeader
        title={m('title')}
        breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: m('kb'), href: '/agent/kb' }, { label: m('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SectionNav {...await kbSectionNav(staff, 'templates')}>
        <div className="flex flex-col gap-6">
          <p className="max-w-prose text-secondary-foreground">{manager ? m('intro') : m('introReader')}</p>
          {error && ERRORS.has(error) && (
            <FocusNotice className="scroll-mt-header">
              <Alert tone="danger">{m(`errors.${error}`)}</Alert>
            </FocusNotice>
          )}
          {done === 'deleted' && (
            <FocusNotice className="scroll-mt-header">
              <Alert tone="success">{m('done.deleted')}</Alert>
            </FocusNotice>
          )}
          {templates.length === 0 ? (
            <EmptyState title={m('empty.title')} text={m('empty.text')} />
          ) : (
            <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-labelledby="kb-templates-title">
              <h2 id="kb-templates-title" className="sr-only">
                {m('listLabel')}
              </h2>
              <table className="w-full text-sm" aria-label={m('listLabel')} data-testid="kb-templates">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    {(['name', 'type', 'language'] as const).map((column) => (
                      <th key={column} scope="col" className="px-3 py-2 text-start font-medium">
                        {m(`columns.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {templates.map((row) => (
                    <tr key={row.templateId} data-template={row.templateId} className="border-b border-border align-top last:border-b-0">
                      <th scope="row" className="px-3 py-3 text-start font-normal">
                        <span className="flex flex-wrap items-center gap-2">
                          <Link href={`/agent/kb/templates/${row.templateId}`} className="break-words font-semibold text-link underline-offset-2 hover:underline" lang={row.locale}>
                            {row.name}
                          </Link>
                          {row.isDefault && <StatusLabel tone="gray">{m('defaultMark')}</StatusLabel>}
                        </span>
                      </th>
                      <td className="px-3 py-3">{k(`types.${row.type}`)}</td>
                      <td className="px-3 py-3">{s(`locales.${row.locale}`)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {manager && (
            <section aria-labelledby="template-create" className="flex flex-col gap-3">
              <h2 id="template-create" className="text-lg font-semibold">
                {m('create.title')}
              </h2>
              <p className="max-w-prose text-sm text-secondary-foreground">{m('create.hint')}</p>
              <Card className="max-w-prose">
                <CardContent className="pt-6">
                  <form action={createTemplateAction} className="flex flex-col gap-4">
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="template-name">{m('create.name')}</Label>
                      <Input id="template-name" name="name" required maxLength={TEMPLATE_NAME_MAX} autoComplete="off" />
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="template-type">{m('create.type')}</Label>
                      <Select id="template-type" name="type" defaultValue="instruction">
                        {TEMPLATE_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {k(`types.${type}`)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <div className="flex flex-col gap-1">
                      <Label htmlFor="template-locale">{m('create.locale')}</Label>
                      <Select id="template-locale" name="locale" defaultValue="ru">
                        {LOCALES.map((locale) => (
                          <option key={locale} value={locale}>
                            {s(`locales.${locale}`)}
                          </option>
                        ))}
                      </Select>
                    </div>
                    <SubmitButton className="self-start">{m('create.submit')}</SubmitButton>
                  </form>
                </CardContent>
              </Card>
            </section>
          )}
        </div>
      </SectionNav>
    </>
  );
}

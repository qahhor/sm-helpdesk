import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { Link } from '@/i18n/navigation';
import { LOCALES, type Locale } from '@/i18n/locales';
import { KB_LEVEL_MAX, KB_LEVELS } from '@/modules/hdk/api/constants';
import { GLOSSARY_QUERY_MAX, type GlossaryTerm } from '@/modules/hdk/api/glossary-rules';
import { listGlossary } from '@/modules/hdk/api/glossary';
import { myLevels } from '@/modules/hdk/api/spaces';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { buttonVariants } from '@/ui/components/button';
import { Card } from '@/ui/components/card';
import { EmptyState } from '@/ui/components/EmptyState';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SectionNav } from '@/ui/components/SectionNav';
import { kbSectionNav } from '../section-nav';
import { deleteGlossaryAction } from './actions';
import { GlossaryForm, type GlossaryFormLabels } from './GlossaryForm';

import { SubmitButton } from '@/ui/components/SubmitButton';
export const generateMetadata = localizedTitle('agent.kb.glossary.title');

// Глоссарий статей (веха K5, поток Б, задача 5; KB-40, UX-W-15; решения 8 и 9 плана K5, решение 0241). Видит сотрудник
// с уровнем 1 хотя бы в одном пространстве (глоссарий общий), остальным "не найдено". Добавляет, правит и удаляет
// управляющий (уровень 5 хотя бы в одном пространстве). Список по образцу "Шаблонов": таблица, поиск по любому языку,
// форма термина на трёх языках под списком; правка открывает ту же форму с термином.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);
const DONE = new Set(['created', 'saved', 'deleted']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type Query = { q?: string; edit?: string; error?: string; done?: string };

/** Варианты по языкам: строка языка с подписью, языки без вариантов не показаны. */
function Variants({ variants, locales }: { variants: GlossaryTerm['allowed']; locales: Record<Locale, string> }) {
  const present = LOCALES.filter((locale) => (variants[locale]?.length ?? 0) > 0);
  if (present.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {present.map((locale) => (
        <li key={locale}>
          <span className="text-secondary-foreground">{locales[locale]}: </span>
          <span lang={locale}>{variants[locale]!.join(', ')}</span>
        </li>
      ))}
    </ul>
  );
}

export default async function KbGlossaryPage({ searchParams }: { searchParams: Promise<Query> }) {
  const staff = await requireStaffActor();
  const levels = Object.values(await myLevels(staff));
  if (!levels.some((level) => level >= KB_LEVELS.reader)) notFound();
  const manager = levels.some((level) => level >= KB_LEVEL_MAX);
  const { q: rawQ, edit, error, done } = await searchParams;
  const q = typeof rawQ === 'string' ? rawQ.trim().slice(0, GLOSSARY_QUERY_MAX) : '';
  const terms = await listGlossary(staff, q ? { q } : undefined);
  const editing = manager && edit && UUID.test(edit) ? ((await listGlossary(staff)).find((term) => term.termId === edit.toLowerCase()) ?? null) : null;
  const t = await getTranslations('agent');
  const g = await getTranslations('agent.kb.glossary');
  const s = await getTranslations('agent.solutions');
  const locales = Object.fromEntries(LOCALES.map((locale) => [locale, s(`locales.${locale}`)])) as Record<Locale, string>;
  const formLabels = (title: string, submit: string): GlossaryFormLabels => ({
    title,
    hint: g('form.hint'),
    locales,
    term: g('form.term'),
    forbidden: g('form.forbidden'),
    forbiddenHint: g('form.forbiddenHint'),
    allowed: g('form.allowed'),
    allowedHint: g('form.allowedHint'),
    note: g('form.note'),
    noteHint: g('form.noteHint'),
    submit,
  });

  return (
    <>
      <PageHeader
        title={g('title')}
        breadcrumbs={[{ label: t('nav.groups.knowledge') }, { label: g('kb'), href: '/agent/kb' }, { label: g('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SectionNav {...await kbSectionNav(staff, 'glossary')}>
        <div className="flex flex-col gap-6">
          <p className="max-w-prose text-secondary-foreground">{manager ? g('intro') : g('introReader')}</p>
          {error && ERRORS.has(error) && (
            <FocusNotice className="scroll-mt-header">
              <Alert tone="danger">{g(`errors.${error}`)}</Alert>
            </FocusNotice>
          )}
          {done && DONE.has(done) && (
            <FocusNotice className="scroll-mt-header">
              <Alert tone="success">{g(`done.${done}`)}</Alert>
            </FocusNotice>
          )}
          <form role="search" aria-label={g('search.label')} className="flex flex-wrap items-end gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="glossary-q">{g('search.label')}</Label>
              <Input id="glossary-q" name="q" type="search" defaultValue={q} maxLength={GLOSSARY_QUERY_MAX} autoComplete="off" />
            </div>
            <SubmitButton variant="secondary">
              {g('search.submit')}
            </SubmitButton>
            {q && (
              <Link href="/agent/kb/glossary" className="text-link underline-offset-2 hover:underline">
                {g('search.reset')}
              </Link>
            )}
          </form>
          {terms.length === 0 ? (
            q ? (
              <EmptyState title={g('empty.searchTitle')} text={g('empty.searchText')} />
            ) : (
              <EmptyState title={g('empty.title')} text={manager ? g('empty.text') : g('empty.textReader')} />
            )
          ) : (
            <Card className="overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-ring" tabIndex={0} role="group" aria-labelledby="kb-glossary-title">
              <h2 id="kb-glossary-title" className="sr-only">
                {g('listLabel')}
              </h2>
              <table className="w-full text-sm" aria-label={g('listLabel')} data-testid="kb-glossary">
                <thead>
                  <tr className="border-b border-border text-muted-foreground">
                    {(['term', 'forbidden', 'allowed', 'note', ...(manager ? (['actions'] as const) : [])] as const).map((column) => (
                      <th key={column} scope="col" className="px-3 py-2 text-start font-medium">
                        {g(`columns.${column}`)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {terms.map((term) => (
                    <tr key={term.termId} data-term={term.termId} className="border-b border-border align-top last:border-b-0">
                      <th scope="row" className="px-3 py-3 text-start font-normal">
                        <ul className="flex flex-col gap-1">
                          {LOCALES.filter((locale) => term.terms[locale]).map((locale) => (
                            <li key={locale}>
                              <span className="text-secondary-foreground">{locales[locale]}: </span>
                              <span lang={locale} className={locale === 'ru' ? 'font-semibold' : undefined}>
                                {term.terms[locale]}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </th>
                      <td className="px-3 py-3">
                        <Variants variants={term.forbidden} locales={locales} />
                      </td>
                      <td className="px-3 py-3">
                        <Variants variants={term.allowed} locales={locales} />
                      </td>
                      <td className="max-w-prose px-3 py-3 break-words">{term.note}</td>
                      {manager && (
                        <td className="px-3 py-3">
                          <Link href={`/agent/kb/glossary?edit=${term.termId}#glossary-form`} className="text-link underline-offset-2 hover:underline" aria-label={g('editOf', { term: term.terms.ru ?? '' })}>
                            {g('edit')}
                          </Link>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          )}

          {manager && editing && (
            <>
              <GlossaryForm term={editing} labels={formLabels(g('form.editTitle', { term: editing.terms.ru ?? '' }), g('form.save'))} />
              <div className="flex flex-wrap items-center gap-3">
                <Link href="/agent/kb/glossary" className={buttonVariants({ variant: 'secondary', size: 'small' })}>
                  {g('form.cancel')}
                </Link>
                <form action={deleteGlossaryAction} className="flex flex-wrap items-center gap-3" data-testid="glossary-delete">
                  <input type="hidden" name="termId" value={editing.termId} />
                  <label className="flex items-center gap-2 text-sm">
                    <input type="checkbox" name="confirm" required className="size-4 accent-primary" />
                    {g('form.deleteConfirm')}
                  </label>
                  <SubmitButton variant="danger" size="small">
                    {g('form.delete')}
                  </SubmitButton>
                </form>
              </div>
            </>
          )}
          {manager && !editing && <GlossaryForm labels={formLabels(g('form.createTitle'), g('form.create'))} />}
        </div>
      </SectionNav>
    </>
  );
}

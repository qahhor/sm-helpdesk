import { localizedTitle } from '@/i18n/page-metadata';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, LOCALES } from '@/i18n/locales';
import { canWriteSolutions } from '@/modules/hdk/api/editor';
import { ARTICLE_TYPES, KB_LEVELS, TITLE_MAX } from '@/modules/hdk/api/constants';
import { listSpaces } from '@/modules/hdk/api/spaces';
import { listActiveModules } from '@/modules/hdr/api';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { spaceName } from '../../kb/spaces/names';
import { createSolutionAction } from '../actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

export const generateMetadata = localizedTitle('agent.solutions.newTitle');

// Новое решение (план M5, задача 3; UX-W-01): язык оригинала, модуль, заголовок и флаг "только через сотрудника".
// После создания открывается редактор с тремя блоками формы. Из списка частых ошибок без решения (FR-MET-05)
// страница открывается с сигнатурой: новое решение сразу к ней привязывается. Веха K0, задача 5: вид статьи и
// пространство (только где сотрудник автор и выше); без выбора пространство по аудитории, как раньше.

const ERRORS = new Set(['forbidden', 'invalid_input', 'not_found', 'conflict']);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewSolutionPage({ searchParams }: { searchParams: Promise<{ error?: string; signature?: string }> }) {
  const staff = await requireStaffActor();
  if (!(await canWriteSolutions(staff))) notFound();
  const t = await getTranslations('agent');
  const s = await getTranslations('agent.solutions');
  const locale = await getLocale();
  const { error, signature } = await searchParams;
  const modules = await listActiveModules(staff.actor, locale);
  const k = await getTranslations('agent.kb');
  const place = isLocale(locale) ? locale : 'ru';
  const visible = await listSpaces(staff);
  const spaces = visible.filter((space) => space.level >= KB_LEVELS.author);
  // Названия пространств "по видимости" из базы: после переименования подсказка не устареет (проверка K0, F18).
  const nameByCode = (code: string) => {
    const space = visible.find((row) => row.code === code);
    return space ? spaceName(space.names, place, code) : code;
  };
  return (
    <>
      <PageHeader
        title={s('newTitle')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: s('title'), href: '/agent/solutions' }, { label: s('newTitle') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      {error && ERRORS.has(error) && <Alert tone="danger">{error === 'conflict' ? s('space.conflict') : error === 'not_found' ? s('space.error') : s(`errors.${error}`)}</Alert>}
      <Card className="max-w-prose">
        <CardContent className="pt-6">
          <form action={createSolutionAction} className="flex flex-col gap-4">
            {/* "Создать решение" из списка частых ошибок без решения (FR-MET-05): сигнатура привяжется после создания. */}
            {signature && UUID.test(signature) && <input type="hidden" name="signatureId" value={signature} />}
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-title">{s('fields.title')}</Label>
              <Input id="new-title" name="title" maxLength={TITLE_MAX} autoComplete="off" />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-locale">{s('fields.locale')}</Label>
              <Select id="new-locale" name="locale" defaultValue={locale}>
                {LOCALES.map((value) => (
                  <option key={value} value={value}>
                    {s(`locales.${value}`)}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-module">{s('fields.module')}</Label>
              <Select id="new-module" name="moduleId" defaultValue="">
                <option value="">{s('noModule')}</option>
                {modules.map((m) => (
                  <option key={m.moduleId} value={m.moduleId}>
                    {m.name}
                  </option>
                ))}
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-type">{s('space.type')}</Label>
              <Select id="new-type" name="type" defaultValue="solution" aria-describedby="new-type-hint">
                {ARTICLE_TYPES.map((value) => (
                  <option key={value} value={value}>
                    {k(`types.${value}`)}
                  </option>
                ))}
              </Select>
              <span id="new-type-hint" className="text-xs text-secondary-foreground">
                {s('space.regulationHint')}
              </span>
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="new-space">{s('space.space')}</Label>
              <Select id="new-space" name="spaceCode" defaultValue="" aria-describedby="new-space-hint">
                <option value="">{s('space.byAudience', { clients: nameByCode('clients'), internal: nameByCode('internal') })}</option>
                {spaces.map((space) => (
                  <option key={space.code} value={space.code}>
                    {spaceName(space.names, place, space.code)}
                  </option>
                ))}
              </Select>
              <span id="new-space-hint" className="text-xs text-secondary-foreground">
                {s('space.spaceHint')}
              </span>
            </div>
            <label className="flex items-start gap-2 text-sm">
              <Checkbox name="internal" className="mt-0.5" />
              <span>
                <span className="font-medium">{s('fields.internal')}</span>
                <span className="block text-secondary-foreground">{s('fields.internalHint')}</span>
              </span>
            </label>
            <SubmitButton className="self-start">
              {s('create')}
            </SubmitButton>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

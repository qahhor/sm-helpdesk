import { localizedTitle } from '@/i18n/page-metadata';
import { randomUUID } from 'node:crypto';
import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { isLocale, type Locale } from '@/i18n/locales';
import { KB_LEVEL_MAX, SPACE_CODE_PATTERN, SPACE_CODES, SPACE_NAME_MAX } from '@/modules/hdk/api/constants';
import { helpSiteOfSpace, spaceDetail } from '@/modules/hdk/api/spaces';
import { listStaffDirectory, requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { Card, CardContent } from '@/ui/components/card';
import { Link } from '@/i18n/navigation';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { Select } from '@/ui/components/select';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { saveSpaceAction, setSpaceArchivedAction } from '../actions';
import { spaceName } from '../names';
import { DomainForm } from './DomainForm';
import { HelpSiteForm } from './HelpSiteForm';
import { LevelsTable } from './LevelsTable';
import { PolicyForm } from './PolicyForm';
import { RefocusMoved } from '../../_flow/RefocusMoved';
import { SectionsTree } from './SectionsTree';
import { SectionTitle } from '@/ui/components/typography';
import { DisclosureSummary } from '@/ui/components/DisclosureSummary';
import { can } from '@/modules/hdc/api';
import { ConfirmSubmit } from '@/ui/components/ConfirmSubmit';
import { getDates } from '@/i18n/dates';

export const generateMetadata = localizedTitle('agent.kb.spaces.title');

// Настройки пространства базы знаний (веха K0, задача 5; ТЗ 18.5, KB-25, KB-33; решение 0193): названия на трёх
// языках, аудитория, уровни ролей, личные уровни и дерево разделов. Только управляющий (уровень 5), остальным
// "не найдено". У пространств по умолчанию аудитория public не предлагается (решение 0188, пункт 5): у Справки она
// показана текстом. Новое пространство можно открыть всем и сделать отдельной справкой (EXT1-4d, решение 0347).

const ERRORS = new Set(['forbidden', 'stale_session', 'invalid_input', 'invalid_section', 'not_found', 'conflict_space', 'conflict_section', 'duplicate_section']);
/** Части страницы, где стоит итог действия (at в адресе, проверка K0, F1); без at итог вверху страницы. */
const AREAS = ['levels', 'members', 'sections'] as const;
type Area = (typeof AREAS)[number] | 'top';
const DONE = new Set(['spaceCreated', 'spaceSaved', 'spaceArchived', 'spaceRestored', 'levelSaved', 'memberSaved', 'sectionSaved', 'sectionMoved', 'sectionDeleted']);
const STAFF_AUDIENCES = ['internal', 'clients'] as const;
const OPEN_AUDIENCES = ['internal', 'clients', 'public'] as const;

export default async function KbSpacePage({ params, searchParams }: { params: Promise<{ code: string }>; searchParams: Promise<{ done?: string; error?: string; at?: string; moved?: string; by?: string; policy?: string; site?: string; domain?: string }> }) {
  const staff = await requireStaffActor();
  const { code } = await params;
  if (!SPACE_CODE_PATTERN.test(code)) notFound();
  const detail = await spaceDetail(staff, { code });
  if (!detail || detail.level < KB_LEVEL_MAX) notFound();
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.spaces');
  const d = await getDates();
  const page = await getLocale();
  const locale: Locale = isLocale(page) ? page : 'ru';
  const { done, error, at: atParam, moved, by, policy, site: siteResult, domain: domainResult } = await searchParams;
  const at: Area = (AREAS as readonly string[]).includes(atParam ?? '') ? (atParam as Area) : 'top';
  const directory = await listStaffDirectory(staff);
  const name = spaceName(detail.names, locale, detail.code);
  const reauth = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/kb/spaces/${detail.code}`)}`;
  // Пространства по умолчанию (решение 0188): Справка всегда открыта, клиентская и внутренняя не открываются.
  const isDefault = (SPACE_CODES as readonly string[]).includes(detail.code);
  const audienceFixed = isDefault && detail.maxAudience === 'public';
  const audiences = isDefault ? STAFF_AUDIENCES : OPEN_AUDIENCES;
  const helpSite = isDefault ? null : await helpSiteOfSpace(staff, { code: detail.code });
  // Итог действия рядом с его формой: при длинной странице он в окне, с фокусом и ссылкой "Войти заново" (F1).
  const notice =
    done && DONE.has(done) ? (
      <Alert tone="success">{k(`done.${done}`)}</Alert>
    ) : error && ERRORS.has(error) ? (
      <Alert tone="danger">
        {k(`errors.${error}`)}{' '}
        {error === 'stale_session' && (
          <a href={reauth} className="font-semibold underline">
            {k('reauth')}
          </a>
        )}
      </Alert>
    ) : null;
  // Новый ключ на каждый ответ сервера: тот же итог второй раз (два сохранения уровня подряд) снова получает фокус, иначе
  // сообщение осталось бы прежним элементом, а Next.js после перехода прокрутил бы страницу вверх.
  const noticeKey = randomUUID();
  // После перестановки фокус остаётся на разделе, итог читается как описание кнопки (HDK2, У21).
  const movedSection = done === 'sectionMoved' && at === 'sections' ? detail.sections.find((section) => section.sectionId === moved)?.sectionId : undefined;
  const noticeAt = (area: Area) =>
    notice && at === area ? (
      <FocusNotice key={noticeKey} className="scroll-mt-header" dropParams={['done', 'error']}>
        {notice}
      </FocusNotice>
    ) : null;

  return (
    <>
      <PageHeader
        title={name}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: k('kb') }, { label: k('title'), href: '/agent/kb/spaces' }, { label: name }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <div className="flex flex-col gap-6" data-testid="kb-space" data-space={detail.code}>
        {noticeAt('top')}
        {detail.archivedOn && <Alert tone="info" live={false}>{k('archive.state', { date: d.date(detail.archivedOn) })}</Alert>}
        <p className="text-sm text-secondary-foreground">{k('reauthNote')}</p>

        <section aria-labelledby="space-settings" className="flex scroll-mt-header flex-col gap-3">
          <SectionTitle id="space-settings">
            {k('settings.title')}
          </SectionTitle>
          <Card className="max-w-prose">
            <CardContent className="pt-6">
              <form action={saveSpaceAction} className="flex flex-col gap-4">
                <input type="hidden" name="code" value={detail.code} />
                {(['ru', 'uz', 'en'] as const).map((lang) => (
                  <div key={lang} className="flex flex-col gap-1">
                    <Label htmlFor={`space-name-${lang}`}>{k('nameIn', { language: k(`languages.${lang}`) })}</Label>
                    <Input
                      id={`space-name-${lang}`}
                      name={`name_${lang}`}
                      defaultValue={detail.names[lang] ?? ''}
                      required={lang === 'ru'}
                      maxLength={SPACE_NAME_MAX}
                      autoComplete="off"
                      lang={lang}
                    />
                  </div>
                ))}
                {/* Подпись базы: строка под названием на главной сайта и в списке баз (план HDK3, Д2). */}
                <details open={Object.values(detail.descriptions).some(Boolean)}>
                  <DisclosureSummary className="text-sm text-link">{k('settings.description')}</DisclosureSummary>
                  <div className="flex flex-col gap-3 pt-1">
                    {(['ru', 'uz', 'en'] as const).map((lang) => (
                      <div key={lang} className="flex flex-col gap-1">
                        <Label htmlFor={`space-description-${lang}`}>{k('settings.descriptionIn', { language: k(`languages.${lang}`) })}</Label>
                        <Input id={`space-description-${lang}`} name={`description_${lang}`} defaultValue={detail.descriptions[lang] ?? ''} maxLength={500} autoComplete="off" lang={lang} />
                      </div>
                    ))}
                  </div>
                </details>
                <div className="flex flex-col gap-1">
                  {audienceFixed ? (
                    <>
                      <input type="hidden" name="maxAudience" value={detail.maxAudience} />
                      <span className="text-sm font-medium">{k('settings.audience')}</span>
                      <p>{k(`audiences.${detail.maxAudience}`)}</p>
                      <p className="text-sm text-secondary-foreground">{k('settings.audienceFixed')}</p>
                    </>
                  ) : (
                    <>
                      <Label htmlFor="space-audience">{k('settings.audience')}</Label>
                      <Select id="space-audience" name="maxAudience" defaultValue={detail.maxAudience}>
                        {audiences.map((audience) => (
                          <option key={audience} value={audience}>
                            {k(`audiences.${audience}`)}
                          </option>
                        ))}
                      </Select>
                    </>
                  )}
                </div>
                <SubmitButton className="self-start">{k('save')}</SubmitButton>
              </form>
            </CardContent>
          </Card>
        </section>

        {detail.kind === 'api' && (
          <Card className="max-w-prose" data-testid="space-api-docs">
            <CardContent className="flex flex-col items-start gap-3 pt-6">
              <SectionTitle>{t('kb.apiDocs.title')}</SectionTitle>
              <p className="text-secondary-foreground">{t('kb.apiDocs.spaceCard')}</p>
              <Link href={`/agent/kb/spaces/${detail.code}/api`} className={buttonVariants({ variant: 'primary' })}>{t('kb.apiDocs.openDocs')}</Link>
            </CardContent>
          </Card>
        )}

        <PolicyForm detail={detail} result={policy} reauth={reauth} />
        {!isDefault && <HelpSiteForm code={detail.code} isPublic={detail.maxAudience === 'public'} site={helpSite} result={siteResult} reauth={reauth} locale={locale} />}
        {helpSite && detail.maxAudience === 'public' && <DomainForm code={detail.code} site={helpSite} result={domainResult} reauth={reauth} />}
        <LevelsTable code={detail.code} roleLevels={detail.roleLevels} members={detail.members} staff={directory} levelsNotice={noticeAt('levels')} membersNotice={noticeAt('members')} />
        <SectionsTree code={detail.code} sections={detail.sections} locale={locale} moved={movedSection} notice={movedSection ? (
          <>
            <div id="move-result">{notice}</div>
            <RefocusMoved key={noticeKey} row={movedSection} action={by ?? ''} dropParams={['done', 'at', 'moved', 'by']} />
          </>
        ) : noticeAt('sections')} />
        {!isDefault && can(staff, 'settings.manage') && (
          <section aria-labelledby="space-archive" className="flex flex-col gap-3" data-testid="space-archive">
            <SectionTitle id="space-archive">{k('archive.title')}</SectionTitle>
            <p className="max-w-prose text-sm text-secondary-foreground">{k(detail.archivedOn ? 'archive.restoreHint' : 'archive.hint')}</p>
            <form action={setSpaceArchivedAction}>
              <input type="hidden" name="code" value={detail.code} />
              <input type="hidden" name="archived" value={detail.archivedOn ? 'no' : 'yes'} />
              {detail.archivedOn ? <SubmitButton variant="secondary">{k('archive.restore')}</SubmitButton> : (
                <ConfirmSubmit label={k('archive.submit')} question={k('archive.question', { count: detail.activeArticles })} confirm={k('archive.confirm')} cancel={k('sections.cancel')} />
              )}
            </form>
          </section>
        )}
      </div>
    </>
  );
}

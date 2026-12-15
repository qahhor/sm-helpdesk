import { localizedTitle } from '@/i18n/page-metadata';
import { getLocale, getTranslations } from 'next-intl/server';
import { aiDailyLimitSetting } from '@/modules/hda/api/settings';
import { aiAuthoringSetting } from '@/modules/hdk/api/ai-authoring';
import { allowedDomainsSetting } from '@/modules/hdk/api/publish';
import { POPULAR_QUERIES_MAX, POPULAR_QUERY_MAX, popularQueriesSetting } from '@/modules/hdk/api/popular-queries';
import { currentProductVersionSetting } from '@/modules/hdk/api/screenshots';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Input } from '@/ui/components/input';
import { Card, CardContent } from '@/ui/components/card';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { Textarea } from '@/ui/components/textarea';
import { settingsNav } from '../sections';
import { saveAiAuthoringAction, saveAiLimitAction, saveAllowedDomainsAction, savePopularQueriesAction, saveProductVersionAction } from './actions';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

export const generateMetadata = localizedTitle('agent.settings.knowledge.title');

// "Решения" (план M5, задача 4; FR-SOL-04): разрешённые домены ссылок. Ссылка решения на другой домен не публикуется
// вовсе; ссылки внутрь портала разрешены всегда. Пустой список: внешние ссылки не публикуются. Там же суточный предел
// вызовов AI на черновики и переводы (план M5, решение 13). Веха K5: текущая версия Smartup для напоминания о старых
// снимках (задача 13, UX-W-19) и включение проверки качества и черновиков с Claude (kb.ai_authoring_enabled).

const ERRORS = new Set(['forbidden', 'invalid_input']);

export default async function KnowledgeSettingsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; value?: string }> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.settings.knowledge');
  const locale = await getLocale();
  const { done, error, value } = await searchParams;
  const domains = await allowedDomainsSetting(staff);
  const aiLimit = await aiDailyLimitSetting(staff);
  const productVersion = await currentProductVersionSetting(staff);
  const aiAuthoring = await aiAuthoringSetting(staff);
  const popularQueries = await popularQueriesSetting(staff);
  return (
    <>
      <PageHeader
        title={k('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: k('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('knowledge')}>
        {done === 'saved' && <Alert tone="success">{k('saved')}</Alert>}
        {done === 'ai_limit' && <Alert tone="success">{k('aiLimit.saved')}</Alert>}
        {error === 'ai_limit' && <Alert tone="danger">{k('aiLimit.invalid')}</Alert>}
        {done === 'product_version' && <Alert tone="success">{k('productVersion.saved')}</Alert>}
        {error === 'product_version' && <Alert tone="danger">{k('productVersion.invalid')}</Alert>}
        {done === 'ai_authoring' && <Alert tone="success">{k('aiAuthoring.saved')}</Alert>}
        {done === 'popular_queries' && <Alert tone="success">{k('popularQueries.saved')}</Alert>}
        {error === 'popular_queries' && <Alert tone="danger">{k('popularQueries.invalid', { count: POPULAR_QUERIES_MAX, length: POPULAR_QUERY_MAX })}</Alert>}
        {error === 'domain' && <Alert tone="danger">{k('errors.domain', { value: (value ?? '').slice(0, 100) })}</Alert>}
        {error === 'stale_session' && (
          <Alert tone="danger">
            {k('errors.stale_session')}{' '}
            <a href={`/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/knowledge`)}`} className="font-semibold underline">
              {k('reauth')}
            </a>
          </Alert>
        )}
        {error && ERRORS.has(error) && <Alert tone="danger">{k(`errors.${error}`)}</Alert>}
        <p className="text-secondary-foreground">{k('intro')}</p>
        {domains.length === 0 && <Alert tone="info">{k('empty')}</Alert>}
        <Card>
          <CardContent className="pt-6">
            <form action={saveAllowedDomainsAction} className="flex flex-col gap-2">
              <Label htmlFor="allowed-domains">{k('label')}</Label>
              <Textarea id="allowed-domains" name="domains" rows={6} defaultValue={domains.join('\n')} aria-describedby="allowed-domains-hint" />
              <p id="allowed-domains-hint" className="text-sm text-secondary-foreground">
                {k('hint')}
              </p>
              <SubmitButton variant="secondary" className="self-start">
                {k('save')}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 pt-6">
            <h2 className="text-lg font-semibold">{k('aiLimit.title')}</h2>
            <p id="ai-limit-intro" className="text-sm text-secondary-foreground">
              {k('aiLimit.intro')}
            </p>
            <form action={saveAiLimitAction} className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="ai-limit">{k('aiLimit.label')}</Label>
                <Input id="ai-limit" name="limit" type="number" min={0} max={10000} step={1} required defaultValue={aiLimit} aria-describedby="ai-limit-intro" />
              </div>
              <SubmitButton variant="secondary">
                {k('aiLimit.save')}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 pt-6">
            <h2 className="text-lg font-semibold">{k('productVersion.title')}</h2>
            <p id="product-version-intro" className="text-sm text-secondary-foreground">
              {k('productVersion.intro')}
            </p>
            <form action={saveProductVersionAction} className="flex flex-wrap items-end gap-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="product-version">{k('productVersion.label')}</Label>
                <Input id="product-version" name="version" maxLength={12} inputMode="decimal" autoComplete="off" defaultValue={productVersion ?? ''} aria-describedby="product-version-intro product-version-hint" />
                <span id="product-version-hint" className="text-xs text-secondary-foreground">
                  {k('productVersion.hint')}
                </span>
              </div>
              <SubmitButton variant="secondary">
                {k('productVersion.save')}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="flex flex-col gap-2 pt-6">
            <h2 className="text-lg font-semibold">{k('aiAuthoring.title')}</h2>
            <p id="ai-authoring-intro" className="text-sm text-secondary-foreground">
              {k('aiAuthoring.intro')}
            </p>
            <form action={saveAiAuthoringAction} className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-2 text-sm">
                <Checkbox name="enabled" defaultChecked={aiAuthoring} aria-describedby="ai-authoring-intro" />
                {k('aiAuthoring.label')}
              </label>
              <SubmitButton variant="secondary">
                {k('aiAuthoring.save')}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
        {/* "Часто ищут" на главной открытой справки (холст, экран "Справка"; решение 0389 п. 29): фраза на строку, по языкам. */}
        <Card>
          <CardContent className="flex flex-col gap-2 pt-6">
            <h2 className="text-lg font-semibold">{k('popularQueries.title')}</h2>
            <p id="popular-queries-intro" className="text-sm text-secondary-foreground">
              {k('popularQueries.intro', { count: POPULAR_QUERIES_MAX, length: POPULAR_QUERY_MAX })}
            </p>
            <form action={savePopularQueriesAction} className="flex flex-col gap-3" data-testid="popular-queries-form">
              <div className="grid grid-cols-1 gap-3 laptop:grid-cols-3">
                {(['ru', 'uz', 'en'] as const).map((lang) => (
                  <div key={lang} className="flex flex-col gap-1">
                    <Label htmlFor={`popular-queries-${lang}`}>{k(`popularQueries.locales.${lang}`)}</Label>
                    <Textarea id={`popular-queries-${lang}`} name={lang} lang={lang} rows={POPULAR_QUERIES_MAX} defaultValue={popularQueries[lang].join('\n')} aria-describedby="popular-queries-intro" />
                  </div>
                ))}
              </div>
              <SubmitButton variant="secondary" className="self-start">
                {k('popularQueries.save')}
              </SubmitButton>
            </form>
          </CardContent>
        </Card>
      </SettingsLayout>
    </>
  );
}

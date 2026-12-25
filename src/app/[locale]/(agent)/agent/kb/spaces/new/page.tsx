import { notFound } from 'next/navigation';
import { getLocale, getTranslations } from 'next-intl/server';
import { localizedTitle } from '@/i18n/page-metadata';
import { SPACE_NAME_MAX } from '@/modules/hdk/api/constants';
import { canCreateSpace } from '@/modules/hdk/api/spaces';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';
import { Card } from '@/ui/components/card';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { KeptForm } from '../../_flow/KeptForm';
import { createSpaceAction } from '../actions';

export const generateMetadata = localizedTitle('agent.kb.spaces.create.title');

// Мастер "Новая база" (план HDK3, Д1): четыре вопроса на одном экране. Код, уровни ролей и правило согласования ставятся
// сами по ответу "кто читает" и меняются потом в карточке базы. Создаёт администратор портала со свежим входом.

const ERRORS = new Set(['forbidden', 'stale_session']);
const AUDIENCES = ['public', 'clients', 'internal'] as const;
const KINDS = ['help', 'api'] as const;

export default async function NewKnowledgeBasePage({ searchParams }: { searchParams: Promise<{ error?: string }> }) {
  const staff = await requireStaffActor();
  if (!canCreateSpace(staff)) notFound();
  const { error } = await searchParams;
  const t = await getTranslations('agent');
  const k = await getTranslations('agent.kb.spaces');
  const n = await getTranslations('agent.kb.spaces.create');
  const locale = await getLocale();
  const reauth = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/kb/spaces/new`)}`;
  return (
    <>
      <PageHeader
        title={n('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: k('title'), href: '/agent/kb/spaces' }, { label: n('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <KeptForm action={createSpaceAction} errors={{ exists: k('errors.exists'), invalid_input: k('errors.invalid_input') }} className="flex max-w-prose flex-col gap-4" data-testid="new-base">
        {error && ERRORS.has(error) && (
          <FocusNotice className="scroll-mt-header" dropParams={['error']}>
            <Alert tone="danger">
              {k(`errors.${error as 'forbidden'}`)}{' '}
              {error === 'stale_session' && <a href={reauth} className="font-semibold underline">{k('reauth')}</a>}
            </Alert>
          </FocusNotice>
        )}
        <Step number={1} title={n('steps.name')}>
          <Input id="base-name" name="name_ru" aria-label={n('steps.name')} required maxLength={SPACE_NAME_MAX} autoComplete="off" lang="ru" autoFocus />
          <details>
            <summary className="min-h-control cursor-pointer content-center text-sm text-link outline-none focus-visible:ring-2 focus-visible:ring-ring">{n('otherLanguages')}</summary>
            <div className="flex flex-col gap-3 pt-1">
              {(['uz', 'en'] as const).map((lang) => (
                <div key={lang} className="flex flex-col gap-1">
                  <Label htmlFor={`base-name-${lang}`}>{k('nameIn', { language: k(`languages.${lang}`) })}</Label>
                  <Input id={`base-name-${lang}`} name={`name_${lang}`} maxLength={SPACE_NAME_MAX} autoComplete="off" lang={lang} />
                </div>
              ))}
            </div>
          </details>
        </Step>
        <Step number={2} title={n('steps.audience')}>
          <Choices name="audience" initial="public" options={AUDIENCES.map((value) => ({ value, title: k(`audiences.${value}`), text: n(`audienceText.${value}`) }))} />
        </Step>
        <Step number={3} title={n('steps.kind')}>
          <Choices name="kind" initial="help" options={KINDS.map((value) => ({ value, title: n(`kinds.${value}`), text: n(`kindText.${value}`) }))} />
        </Step>
        <Step number={4} title={n('steps.address')}>
          <Input id="base-address" name="address" aria-label={n('steps.address')} pattern="[a-z][a-z0-9\-]{1,29}" maxLength={30} autoComplete="off" spellCheck={false} placeholder="docs" aria-describedby="base-address-hint" className="tablet:max-w-xs" />
          <p id="base-address-hint" className="text-sm text-secondary-foreground">{n('addressHint')}</p>
        </Step>
        <SubmitButton variant="primary" className="self-start">{n('submit')}</SubmitButton>
      </KeptForm>
    </>
  );
}

function Step({ number, title, children }: { number: number; title: string; children: React.ReactNode }) {
  return (
    <Card asChild className="flex min-w-0 flex-col gap-3 p-4">
      <fieldset>
        <legend className="float-start flex items-center gap-2 font-semibold">
          <span aria-hidden className="inline-flex size-6 shrink-0 items-center justify-center rounded-chip bg-primary text-xs text-primary-foreground">{number}</span>
          {title}
        </legend>
        {children}
      </fieldset>
    </Card>
  );
}

function Choices({ name, initial, options }: { name: string; initial: string; options: { value: string; title: string; text: string }[] }) {
  return (
    <div className="flex flex-col gap-2">
      {options.map((option) => (
        <label key={option.value} className="flex min-h-control cursor-pointer items-start gap-3 rounded-control border border-border p-3 has-checked:border-primary has-checked:bg-selected has-focus-visible:ring-2 has-focus-visible:ring-ring">
          <input type="radio" name={name} value={option.value} defaultChecked={option.value === initial} className="mt-1 accent-primary outline-none" />
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">{option.title}</span>
            <span className="text-sm text-secondary-foreground">{option.text}</span>
          </span>
        </label>
      ))}
    </div>
  );
}

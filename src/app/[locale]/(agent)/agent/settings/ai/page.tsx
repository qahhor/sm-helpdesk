import { localizedTitle } from '@/i18n/page-metadata';
import type { ReactNode } from 'react';
import { getFormatter, getLocale, getTranslations } from 'next-intl/server';
import { AI_FREE_MODES, AI_MODELS, AI_PURPOSES, AI_REPLY_CHANNELS, AI_REPLY_LIMIT, RESTRICTED_TOPICS, TRIAGE_FIELDS } from '@/modules/hda/api/constants';
import { aiReplyLimits, aiSettingsView, candidateSettingsView, kbAnswerSettingsView } from '@/modules/hda/api/settings';
import { spikeSettingsView } from '@/modules/hda/api/agent-jobs';
import { triageFieldOffs } from '@/modules/hda/api/triage';
import { requireStaffActor } from '@/modules/hdu/api';
import { Alert } from '@/ui/components/alert';

import { Card, CardContent } from '@/ui/components/card';
import { ConfirmDialog } from '@/ui/components/ConfirmDialog';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { PageHeader } from '@/ui/components/PageHeader';
import { SaveBar } from '@/ui/components/SaveBar';
import { saveBarLabels } from '@/ui/components/save-bar-labels';
import { Select } from '@/ui/components/select';
import { SettingsLayout } from '@/ui/components/SettingsLayout';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Textarea } from '@/ui/components/textarea';
import { settingsNav } from '../sections';
import { liftAiCutoffAction, liftTriageFieldOffAction, saveAiFreeSettingsAction, saveAiModelsAction, saveAiSettingsAction, saveCandidateSettingsAction, saveKbAnswerSettingsAction, saveRestrictedTopicsAction, saveAiReplyLimitsAction, saveSpikeSettingsAction } from './actions';
import { AI_TABS, aiTabOf } from './tabs';
import type { AiFormState } from './actions';
import { AiTabForm } from './AiTabForm';
import { AiEnabledToggle } from './AiEnabledToggle';
import { ChartNoAxesColumn, CircleHelp, FileCheck2, GitBranch, MessagesSquare, Settings2, SlidersHorizontal, Tags, Waves } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { firstParam } from '@/lib/search-params';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { FocusNotice } from '@/ui/components/FocusNotice';
import { buttonVariants } from '@/ui/components/button';
import { BudgetInput, Exclusion, Feature } from './Controls';
import { budgetState, firstReplyState } from './presentation';

export const generateMetadata = localizedTitle('agent.settings.ai.title');

const icons = { general: Settings2, free: FileCheck2, kbAnswer: CircleHelp, replyLimits: MessagesSquare, candidates: GitBranch, spikes: Waves, topics: Tags, models: SlidersHorizontal };

async function Spend({ spent, limit, visitors = false }: { spent: number; limit: number; visitors?: boolean }) {
  const [a, format] = await Promise.all([getTranslations('agent.settings.ai'), getFormatter()]);
  const { left, value, phase } = budgetState(spent, limit);
  const money = (usd: number) => format.number(usd, { style: 'currency', currency: 'USD' });
  const title = a(visitors ? 'ui.public' : 'spend.title');
  return (
    <div className="@container min-w-0" data-testid={visitors ? 'kb-answer-spend' : 'ai-spend'}>
      <div className="grid items-center gap-3 @2xl:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 className="text-base font-semibold">{title}</h2>
          <p className="text-sm tabular-nums">{a(visitors ? 'kbAnswer.spend' : 'spend.text', { spent: money(spent), budget: money(limit) })}</p>
        </div>
        <div className="flex min-w-0 flex-col gap-2 text-sm tabular-nums">
          <div className="flex flex-wrap items-center justify-between gap-2">
            {phase === 'zero' || phase === 'full'
              ? <StatusLabel tone="danger">{a('ui.' + phase)}</StatusLabel>
              : <span className="font-semibold">{a('ui.spend', { amount: money(left) })}</span>}
            {phase === 'near' && <StatusLabel tone="orange">{a('ui.near')}</StatusLabel>}
            {limit > 0 && <span>{value}%</span>}
          </div>
          {limit > 0 && <progress aria-label={title} value={value} max={100}
            className={'h-2 w-full appearance-none overflow-hidden rounded-chip bg-accent [&::-webkit-progress-bar]:bg-accent ' + (phase === 'full' ? '[&::-webkit-progress-value]:bg-destructive [&::-moz-progress-bar]:bg-destructive' : phase === 'near' ? '[&::-webkit-progress-value]:bg-warning [&::-moz-progress-bar]:bg-warning' : '[&::-webkit-progress-value]:bg-primary [&::-moz-progress-bar]:bg-primary')} />}
        </div>
      </div>
    </div>
  );
}

// "AI-помощник" (план M5b, задача 1; FR-ADM-09, FR-AI-17, FR-TRI-04, 9.2): общий переключатель, разбор, порог
// уверенности, пределы и расход за месяц, отключённые организации, ответы AI в справке (веха K4), модели по целям,
// отключённые поля разбора. Меняет только администратор со свежим входом; каждое изменение пишется в журнал аудита.
// Вкладки с одной формой и одной полосой "Сохранить" внизу (план U1, решение 8; решение 0305): вкладка в адресе (tab),
// после сохранения открывается та же вкладка по коду итога. Действия "Снять" отключение и "Включить снова" поле разбора
// идут через окно подтверждения (план MR3, задача П; решение 0360).

const DONE = new Set(['saved', 'free', 'models', 'models_changed', 'lifted', 'topics', 'field_on', 'candidates', 'spikes', 'kb_answer', 'replyLimits']);
const LANGS = ['ru', 'uz', 'en'] as const;
const ERRORS = new Set(['forbidden', 'invalid_input']);

/**
 * Форма вкладки: поля в карточке, ниже закреплённая полоса с единственной кнопкой сохранения. Ошибка приходит в форму
 * без потери ввода, с названием поля (HDA2, У2): AiTabForm.
 */
async function TabForm({
  action,
  testId,
  title,
  intro,
  save,
  tab,
  children,
}: {
  action: (state: AiFormState, form: FormData) => Promise<AiFormState>;
  testId?: string;
  title: string;
  intro?: string;
  save: string;
  tab: string;
  children: ReactNode;
}) {
  const a = await getTranslations('agent.settings.ai');
  const locale = await getLocale();
  return (
    <AiTabForm
      key={tab}
      action={action}
      {...(testId ? { testId } : {})}
      labels={{
        errors: Object.fromEntries(['forbidden', 'invalid_input', 'stale_session'].map((code) => [code, a(`errors.${code}`)])),
        invalidField: a('errors.invalidField', { field: '{field}' }),
        invalidTopic: a('errors.invalidTopic', { field: '{field}' }),
        reauth: a('reauth'),
        reauthHref: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/ai?tab=${tab}`)}`,
        leave: a('leaveConfirm'),
        goToField: a('ui.go'),
        ...(tab === 'models' || tab === 'topics' ? { filter: {
          label: a('ui.' + tab), clear: a('ui.clear'), count: a('ui.count'), empty: a('ui.empty'),
        } } : {}),
      }}
      footer={
        <SaveBar labels={await saveBarLabels()}>
          <SubmitButton className="max-w-full whitespace-normal">{save}</SubmitButton>
        </SaveBar>
      }
    >
      <Card>
        <CardContent className="@container flex min-w-0 flex-col gap-4 pt-4">
          <h2 className="text-base font-semibold">{title}</h2>
          {intro && <p className="text-sm text-secondary-foreground">{intro}</p>}
          {(tab === 'models' || tab === 'topics') && <p className="text-sm text-secondary-foreground">{a('ui.keep')}</p>}
          {children}
        </CardContent>
      </Card>
    </AiTabForm>
  );
}

export default async function AiSettingsPage({ searchParams }: PageProps<'/[locale]/agent/settings/ai'>) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const a = await getTranslations('agent.settings.ai');
  const locale = await getLocale();
  const format = await getFormatter();
  const query = await searchParams;
  const [done, issue, tabParam] = [firstParam(query.done), firstParam(query.error), firstParam(query.tab)];
  const error = issue && (issue === 'stale_session' || ERRORS.has(issue)) ? issue : null;
  const tab = aiTabOf(tabParam, done);
  const view = await aiSettingsView(staff);
  // Поля разбора, отключённые ночной задачей за низкую долю принятых (FR-TRI-04).
  const offs = tab === 'general' ? await triageFieldOffs(staff) : [];
  // Кандидаты в решения (план M5c, задача 9): выключатель, дневной предел и пороги склейки.
  const candidates = tab === 'candidates' ? await candidateSettingsView(staff) : null;
  // Всплеск сигнатуры для AI-сотрудника (веха M8b, задача 8): порог организаций и окно.
  const spikes = tab === 'spikes' ? await spikeSettingsView(staff) : null;
  // Ответ AI по справке (веха K4, поток Д; решение 0238): включение и месячный предел посетителей.
  const kbAnswer = tab === 'kbAnswer' ? await kbAnswerSettingsView(staff) : null;
  // Предел ответов Теза по виду канала (веха C4, ТЗ 19.10).
  const replyLimits = tab === 'replyLimits' ? await aiReplyLimits(staff) : null;
  const first = firstReplyState(view);
  const reauth = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/ai?tab=${tab}`)}`;
  return (
    <>
      <PageHeader
        title={a('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: a('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
        action={<Link href="/agent/ai-review" title={a('ui.quality')} className={buttonVariants({ variant: 'secondary', size: 'small' })}>
          <ChartNoAxesColumn className="size-4" aria-hidden /><span className="sr-only tablet:not-sr-only">{a('ui.quality')}</span>
        </Link>}
        meta={<>
          <span className="sr-only tablet:not-sr-only">{a('ui.saved')}</span>
          <span data-first-reply={first}>
            <StatusLabel className="whitespace-normal" tone={first === 'on' ? 'green' : first === 'off' ? 'gray' : 'orange'}>
              {a('ui.first')} · {a('ui.first_' + first)}
            </StatusLabel>
          </span>
          <StatusLabel className="whitespace-normal" tone={view.triageEnabled ? 'teal' : 'gray'}>
            {a('ui.triage')} · {a(view.triageEnabled ? 'ui.suggestionsOn' : 'ui.suggestionsOff')}
          </StatusLabel>
        </>}
      />
      <SettingsLayout {...await settingsNav('ai')}>
        <nav aria-label={a('tabs.label')} className="grid grid-cols-2 gap-1 border-b border-border tablet:grid-cols-4 desktop:flex desktop:flex-wrap">
          {AI_TABS.map(key => {
            const Icon = icons[key];
            const active = tab === key;
            return (
              <Link key={key} data-tab={key} aria-current={active ? 'page' : undefined} href={'/agent/settings/ai?tab=' + key}
                className={'inline-flex min-h-control min-w-0 items-center gap-2 rounded-t-control border-b-2 px-2 py-2 text-caption font-medium wrap-anywhere tablet:text-sm focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring tablet:grow-0 ' +
                  (active ? 'border-primary bg-selected font-semibold text-selected-foreground' : 'border-transparent hover:bg-accent')}>
                <Icon className="size-4 shrink-0" aria-hidden />{a('tabs.' + key)}
              </Link>
            );
          })}
        </nav>
        {first === 'blocked' && <Alert tone="info" live={false}>{a('ui.blockedHint')}</Alert>}
        {error || (done && DONE.has(done)) ? (
          <FocusNotice className="scroll-mt-header" dropParams={tabParam ? ['done', 'error'] : ['error']}>
            {error ? (
              <Alert tone="danger">
                {a('errors.' + error)}
                {error === 'stale_session' && <a href={reauth} className="ms-1 font-semibold underline">{a('reauth')}</a>}
              </Alert>
            ) : <Alert tone="success">{a('done.' + done)}</Alert>}
          </FocusNotice>
        ) : null}

        {tab === 'general' && (
          <>
            <Card>
              <CardContent className="flex min-w-0 flex-col gap-2 pt-4">
                <Spend spent={view.spentUsd} limit={view.monthlyBudgetUsd} />
                {view.cutoffs.length === 0 ? (
                  <p className="text-sm text-secondary-foreground">{a('spend.noCutoffs')}</p>
                ) : (
                  <ul className="flex flex-col gap-2 rounded-control bg-warning-bg p-3">
                    {view.cutoffs.map((cutoff) => (
                      <li key={cutoff.cutoffId} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="min-w-0 wrap-anywhere">{cutoff.orgId ? a('spend.cutOrg', { name: cutoff.orgName ?? '' }) : cutoff.reason === 'kb_public' ? a('spend.cutPublic') : a('spend.cutAll')}</span>
                        <ConfirmDialog
                          action={liftAiCutoffAction}
                          fields={{ cutoffId: cutoff.cutoffId }}
                          tone="primary"
                          size="small"
                          labels={{ open: a('spend.lift'), title: a('spend.liftTitle'), text: a('spend.liftText'), confirm: a('spend.liftConfirm'), cancel: a('spend.liftCancel'), close: a('spend.liftClose') }}
                        />
                      </li>
                    ))}
                  </ul>
                )}
                {offs.length > 0 && (
                  <section className="mt-4 flex flex-col gap-2" aria-labelledby="ai-auto-off" data-testid="triage-auto-off">
                    <h3 id="ai-auto-off" className="font-semibold">
                      {a('autoOff.title')}
                    </h3>
                    <ul className="flex flex-col gap-2">
                      {offs.map((off) => (
                        <li key={off.offId} className="flex flex-wrap items-center justify-between gap-2">
                          <span className="min-w-0 wrap-anywhere">{a('autoOff.row', { field: a(`fields.${off.field}`), share: format.number(off.share, { style: 'percent' }), count: off.decisions })}</span>
                          <ConfirmDialog
                            action={liftTriageFieldOffAction}
                            fields={{ offId: off.offId }}
                            tone="primary"
                            size="small"
                            labels={{ open: a('autoOff.lift'), title: a('autoOff.liftTitle'), text: a('autoOff.liftText'), confirm: a('autoOff.liftConfirm'), cancel: a('autoOff.liftCancel'), close: a('autoOff.liftClose') }}
                          />
                        </li>
                      ))}
                    </ul>
                  </section>
                )}
              </CardContent>
            </Card>

            <TabForm tab={tab} action={saveAiSettingsAction} title={a('general.title')} save={a('save')}>
              <div className="grid items-start gap-4 @3xl:grid-cols-2">
                <div className="flex min-w-0 flex-col gap-1">
                  <AiEnabledToggle initial={view.enabled} labels={{ enabled: a('general.enabled'), confirm: a('general.disableConfirm'), warning: a('general.disableWarning') }} />
                  <p id="ai-enabled-hint" className="ps-8 text-sm text-secondary-foreground">{a('general.enabledHint')}</p>
                </div>
                <Feature name="newOrgDefault" title={a('general.newOrgDefault')} hint={a('general.newOrgDefaultHint')} initial={view.newOrgDefault} />
                <Feature name="triageEnabled" title={a('general.triageEnabled')} hint={a('ui.triageHint')} initial={view.triageEnabled} />
                <div className="flex min-w-0 flex-col gap-1">
                  <Label htmlFor="ai-min-score">{a('general.minScore')}</Label>
                  <Input id="ai-min-score" name="minScore" type="number" min={0} max={10} step="any" required defaultValue={view.minScore} aria-describedby="ai-min-score-hint" />
                  <p id="ai-min-score-hint" className="text-sm text-secondary-foreground">{a('general.minScoreHint')}</p>
                </div>
              </div>
              <section className="flex flex-col gap-3 border-t border-border pt-4">
                <h3 className="font-semibold">{a('ui.limits')}</h3>
                <div className="grid gap-4 @2xl:grid-cols-2">
                  <BudgetInput name="monthlyBudgetUsd" id="ai-budget" initial={view.monthlyBudgetUsd} title={a('general.budget')} zero={a('ui.noBudget')} hint={a('ui.budgetHint')} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="ai-cutoff">{a('general.cutoff')}</Label>
                    <Input id="ai-cutoff" name="cutoffPercent" type="number" min={1} max={100} step={1} required defaultValue={Math.round(view.cutoffShare * 100)} aria-describedby="ai-cutoff-hint" />
                    <p id="ai-cutoff-hint" className="text-sm text-secondary-foreground">{a('general.cutoffHint')}</p>
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="ai-user-limit">{a('general.userLimit')}</Label>
                    <Input id="ai-user-limit" name="userDailyLimit" type="number" min={0} max={10000} step={1} required defaultValue={view.userDailyLimit} />
                  </div>
                  <div className="flex min-w-0 flex-col gap-1">
                    <Label htmlFor="ai-org-limit">{a('general.orgLimit')}</Label>
                    <Input id="ai-org-limit" name="orgDailyLimit" type="number" min={0} max={100000} step={1} required defaultValue={view.orgDailyLimit} />
                  </div>
                </div>
              </section>
              <fieldset className="flex min-w-0 flex-col gap-3">
                <legend className="mb-1 font-semibold">{a('general.fieldsOff')}</legend>
                <p className="text-sm text-secondary-foreground">{a('general.fieldsOffHint')}</p>
                <div className="grid min-w-0 gap-2 @md:grid-cols-2 @2xl:grid-cols-3 @4xl:grid-cols-5">
                  {TRIAGE_FIELDS.map(field => (
                    <Exclusion key={field} value={field} initial={view.triageFieldsOff.includes(field)}
                      on={a('ui.allow')} off={a('ui.exclude')} {...(offs.some(o => o.field === field) ? { auto: a('ui.auto') } : {})}>
                      {a('fields.' + field)}
                    </Exclusion>
                  ))}
                </div>
              </fieldset>
            </TabForm>
          </>
        )}

        {kbAnswer && (
          <TabForm tab={tab} action={saveKbAnswerSettingsAction} testId="kb-answer-settings" title={a('kbAnswer.title')} intro={a('kbAnswer.intro')} save={a('kbAnswer.save')}>
            <div className="grid gap-4 @3xl:grid-cols-2">
              <Feature name="enabled" title={a('kbAnswer.enabled')} hint={a('kbAnswer.enabledHint')} initial={kbAnswer.enabled} />
              <Feature name="clarify" title={a('kbAnswer.clarify')} hint={a('kbAnswer.clarifyHint')} initial={kbAnswer.clarify} />
            </div>
            <div className="border-t border-border pt-4">
              <Spend visitors spent={kbAnswer.publicSpentUsd} limit={kbAnswer.publicBudgetUsd} />
            </div>
            {view.cutoffs.some(c => c.reason === 'kb_public') && <Alert tone="info" live={false}>{a('ui.publicOff')}</Alert>}
            <BudgetInput name="publicBudgetUsd" id="kb-answer-budget" initial={kbAnswer.publicBudgetUsd}
              title={a('kbAnswer.budget')} zero={a('ui.noPublic')} hint={a('kbAnswer.budgetHint')} />
          </TabForm>
        )}

        {candidates && (
          <TabForm tab={tab} action={saveCandidateSettingsAction} testId="candidate-settings" title={a('candidates.title')} intro={a('candidates.intro')} save={a('candidates.save')}>
            <Feature name="enabled" title={a('candidates.enabled')} initial={candidates.enabled} />
            <div className="grid gap-4 @3xl:grid-cols-3">
              <div className="flex flex-col gap-1">
                <Label htmlFor="cand-limit">{a('candidates.dailyLimit')}</Label>
                <Input id="cand-limit" name="dailyLimit" type="number" min={0} max={1000} step={1} required defaultValue={candidates.dailyLimit} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="cand-published">{a('candidates.published')}</Label>
                <Input id="cand-published" name="publishedPercent" type="number" min={50} max={100} step="any" required defaultValue={Math.round(candidates.publishedSimilarity * 1000) / 10} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="cand-merge">{a('candidates.merge')}</Label>
                <Input id="cand-merge" name="mergePercent" type="number" min={50} max={100} step="any" required defaultValue={Math.round(candidates.mergeSimilarity * 1000) / 10} />
              </div>
            </div>
            <p className="text-sm text-secondary-foreground">{a('candidates.hint')}</p>
          </TabForm>
        )}

        {replyLimits && (
          <TabForm tab={tab} action={saveAiReplyLimitsAction} testId="ai-reply-limits" title={a('replyLimits.title')} intro={a('replyLimits.intro')} save={a('replyLimits.save')}>
            <div className="grid min-w-0 gap-3 @2xl:grid-cols-2">
              {AI_REPLY_CHANNELS.map(channel => (
                <fieldset key={channel} className="min-w-0">
                  <legend className="mb-2 text-sm font-semibold">{a('replyLimits.' + channel)}</legend>
                  <div className="flex gap-2">
                    {Array.from({ length: AI_REPLY_LIMIT }, (_, i) => i + 1).map(value => (
                      <label key={value} className="flex min-h-control flex-1 cursor-pointer items-center justify-center gap-2 rounded-control border border-border font-semibold has-checked:border-primary has-checked:bg-selected has-checked:text-selected-foreground has-focus-visible:ring-2 has-focus-visible:ring-ring">
                        <input type="radio" name={channel} value={value} defaultChecked={replyLimits[channel] === value} className="size-4 accent-primary" />
                        {value}
                      </label>
                    ))}
                  </div>
                </fieldset>
              ))}
            </div>
          </TabForm>
        )}

        {spikes && (
          <TabForm tab={tab} action={saveSpikeSettingsAction} testId="spike-settings" title={a('spikes.title')} intro={a('spikes.intro')} save={a('spikes.save')}>
            <div className="grid gap-4 @2xl:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="spike-orgs">{a('spikes.orgCount')}</Label>
                <Input id="spike-orgs" name="orgCount" type="number" min={2} max={100} step={1} required defaultValue={spikes.orgCount} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="spike-window">{a('spikes.windowMinutes')}</Label>
                <Input id="spike-window" name="windowMinutes" type="number" min={5} max={1440} step={1} required defaultValue={spikes.windowMinutes} />
              </div>
            </div>
          </TabForm>
        )}

        {tab === 'free' && (
          <TabForm tab={tab} action={saveAiFreeSettingsAction} title={a('free.title')} intro={a('free.intro')} save={a('save')}>
            {first === 'off' && <Alert tone="info" live={false}>{a('ui.dependency')}</Alert>}
            <div className="flex flex-col gap-1">
              <Label htmlFor="ai-free-mode">{a('general.freeMode')}</Label>
              <Select id="ai-free-mode" name="freeMode" defaultValue={view.freeMode} aria-describedby="ai-free-mode-hint">
                {AI_FREE_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {a(`general.freeModes.${mode}`)}
                  </option>
                ))}
              </Select>
              <p id="ai-free-mode-hint" className="text-sm text-secondary-foreground">
                {a('general.freeModeHint')}
              </p>
            </div>
            <Feature name="readActions" title={a('general.readActions')} hint={a('general.readActionsHint')} initial={view.readActions} />
            <div className="grid gap-4 @2xl:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label htmlFor="ai-free-percent">{a('free.share')}</Label>
                <Input id="ai-free-percent" name="freePercent" type="number" min={0} max={100} step={1} required defaultValue={Math.round(view.freeShare * 100)} aria-describedby="ai-free-percent-hint" />
                <p id="ai-free-percent-hint" className="text-sm text-secondary-foreground">
                  {a('free.shareHint')}
                </p>
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="ai-free-daily">{a('free.dailyLimit')}</Label>
                <Input id="ai-free-daily" name="freeDailyLimit" type="number" min={0} max={100000} step={1} required defaultValue={view.freeDailyLimit} aria-describedby="ai-free-daily-hint" />
                <p id="ai-free-daily-hint" className="text-sm text-secondary-foreground">
                  {a('free.dailyLimitHint')}
                </p>
              </div>
            </div>
          </TabForm>
        )}

        {tab === 'topics' && (
          <TabForm tab={tab} action={saveRestrictedTopicsAction} title={a('topics.title')} intro={a('topics.intro')} save={a('topics.save')}>
            <p className="text-sm text-secondary-foreground">{a('ui.topicHint')}</p>
            {RESTRICTED_TOPICS.map((topic) => (
              <fieldset key={topic} data-setting={a('topics.names.' + topic)} className="min-w-0 border-t border-border pt-2 [&[hidden]]:hidden">
                <legend className="mb-1 font-semibold">{a(`topics.names.${topic}`)}</legend>
                <div className="grid gap-2 @3xl:grid-cols-3">
                  {LANGS.map((lang) => (
                    <div key={lang} className="flex flex-col gap-1">
                      <Label htmlFor={`topic-${topic}-${lang}`}>{a(`topics.langs.${lang}`)}</Label>
                      <Textarea className="field-sizing-fixed min-h-24" id={`topic-${topic}-${lang}`} name={`${topic}.${lang}`} rows={4} defaultValue={view.restrictedTopics[topic][lang].join('\n')} />
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
          </TabForm>
        )}

        {tab === 'models' && (
          <TabForm tab={tab} action={saveAiModelsAction} title={a('models.title')} intro={a('models.intro')} save={a('models.save')}>
            <div className="grid gap-4 @2xl:grid-cols-2">
              {AI_PURPOSES.map((purpose) => (
                <div key={purpose} data-setting={a('purposes.' + purpose)} className="flex min-w-0 flex-col justify-end gap-1 [&[hidden]]:hidden">
                  <Label htmlFor={`ai-model-${purpose}`}>{a(`purposes.${purpose}`)}</Label>
                  <Select id={`ai-model-${purpose}`} name={purpose} defaultValue={view.effectiveModels[purpose]}>
                    {!(AI_MODELS as readonly string[]).includes(view.effectiveModels[purpose]) && <option value={view.effectiveModels[purpose]}>{view.effectiveModels[purpose]}</option>}
                    {AI_MODELS.map((model) => (
                      <option key={model} value={model}>
                        {a(`modelNames.${model}`)}
                      </option>
                    ))}
                  </Select>
                </div>
              ))}
            </div>
          </TabForm>
        )}
      </SettingsLayout>
    </>
  );
}

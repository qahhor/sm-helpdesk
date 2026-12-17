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
import { Tabs } from '@/ui/components/Tabs';
import { Textarea } from '@/ui/components/textarea';
import { settingsNav } from '../sections';
import { liftAiCutoffAction, liftTriageFieldOffAction, saveAiFreeSettingsAction, saveAiModelsAction, saveAiSettingsAction, saveCandidateSettingsAction, saveKbAnswerSettingsAction, saveRestrictedTopicsAction, saveAiReplyLimitsAction, saveSpikeSettingsAction } from './actions';
import { AI_TABS, aiTabOf } from './tabs';
import type { AiFormState } from './actions';
import { AiTabForm } from './AiTabForm';
import { AiEnabledToggle } from './AiEnabledToggle';
import { Checkbox } from '@/ui/components/checkbox';

export const generateMetadata = localizedTitle('agent.settings.ai.title');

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
      action={action}
      {...(testId ? { testId } : {})}
      labels={{
        errors: Object.fromEntries(['forbidden', 'invalid_input', 'stale_session'].map((code) => [code, a(`errors.${code}`)])),
        invalidField: a('errors.invalidField', { field: '{field}' }),
        invalidTopic: a('errors.invalidTopic', { field: '{field}' }),
        reauth: a('reauth'),
        reauthHref: `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/ai?tab=${tab}`)}`,
        leave: a('leaveConfirm'),
      }}
      footer={
        <SaveBar labels={await saveBarLabels()}>
          <SubmitButton>{save}</SubmitButton>
        </SaveBar>
      }
    >
      <Card>
        <CardContent className="flex flex-col gap-4 pt-6">
          <h2 className="text-lg font-semibold">{title}</h2>
          {intro && <p className="text-sm text-secondary-foreground">{intro}</p>}
          {children}
        </CardContent>
      </Card>
    </AiTabForm>
  );
}

export default async function AiSettingsPage({ searchParams }: { searchParams: Promise<{ done?: string; error?: string; tab?: string }> }) {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const t = await getTranslations('agent');
  const a = await getTranslations('agent.settings.ai');
  const locale = await getLocale();
  const format = await getFormatter();
  const { done, error, tab: tabParam } = await searchParams;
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
  const money = (usd: number) => format.number(usd, { style: 'currency', currency: 'USD' });
  const reauth = `/${locale}/staff/login?reauth=1&next=${encodeURIComponent(`/${locale}/agent/settings/ai?tab=${tab}`)}`;
  return (
    <>
      <PageHeader
        title={a('title')}
        breadcrumbs={[{ label: t('home.title'), href: '/agent' }, { label: t('settings.title'), href: '/agent/settings' }, { label: a('title') }]}
        breadcrumbsLabel={t('breadcrumbs')}
      />
      <SettingsLayout {...await settingsNav('ai')}>
        <p className="text-secondary-foreground">{a('intro')}</p>
        <Tabs label={a('tabs.label')} items={AI_TABS.map((key) => ({ key, href: `/agent/settings/ai?tab=${key}`, label: a(`tabs.${key}`) }))} current={tab} />
        {done && DONE.has(done) && <Alert tone="success">{a(`done.${done}`)}</Alert>}
        {error === 'stale_session' && (
          <Alert tone="danger">
            {a('errors.stale_session')}{' '}
            <a href={reauth} className="font-semibold underline">
              {a('reauth')}
            </a>
          </Alert>
        )}
        {error && ERRORS.has(error) && <Alert tone="danger">{a(`errors.${error}`)}</Alert>}

        {tab === 'general' && (
          <>
            <Card>
              <CardContent className="flex flex-col gap-2 pt-6" data-testid="ai-spend">
                <h2 className="text-lg font-semibold">{a('spend.title')}</h2>
                <p>{a('spend.text', { spent: money(view.spentUsd), budget: money(view.monthlyBudgetUsd) })}</p>
                {view.cutoffs.length === 0 ? (
                  <p className="text-sm text-secondary-foreground">{a('spend.noCutoffs')}</p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {view.cutoffs.map((cutoff) => (
                      <li key={cutoff.cutoffId} className="flex flex-wrap items-center justify-between gap-2">
                        <span className="break-words">{cutoff.orgId ? a('spend.cutOrg', { name: cutoff.orgName ?? '' }) : cutoff.reason === 'kb_public' ? a('spend.cutPublic') : a('spend.cutAll')}</span>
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
                          <span className="break-words">{a('autoOff.row', { field: a(`fields.${off.field}`), share: format.number(off.share, { style: 'percent' }), count: off.decisions })}</span>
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
              <AiEnabledToggle initial={view.enabled} labels={{ enabled: a('general.enabled'), confirm: a('general.disableConfirm'), warning: a('general.disableWarning') }} />
              <p id="ai-enabled-hint" className="text-sm text-secondary-foreground">
                {a('general.enabledHint')}
              </p>
              <label className="inline-flex min-h-control items-center gap-3">
                <Checkbox name="triageEnabled" defaultChecked={view.triageEnabled} />
                {a('general.triageEnabled')}
              </label>
              <div className="flex flex-col gap-1">
                <label className="inline-flex min-h-control items-center gap-3">
                  <Checkbox name="newOrgDefault" defaultChecked={view.newOrgDefault} aria-describedby="ai-new-org-hint" />
                  {a('general.newOrgDefault')}
                </label>
                <p id="ai-new-org-hint" className="text-sm text-secondary-foreground">
                  {a('general.newOrgDefaultHint')}
                </p>
              </div>
              <div className="grid gap-4 tablet:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ai-min-score">{a('general.minScore')}</Label>
                  <Input id="ai-min-score" name="minScore" type="number" min={0} max={10} step="any" required defaultValue={view.minScore} aria-describedby="ai-min-score-hint" />
                  <p id="ai-min-score-hint" className="text-sm text-secondary-foreground">
                    {a('general.minScoreHint')}
                  </p>
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ai-budget">{a('general.budget')}</Label>
                  <Input id="ai-budget" name="monthlyBudgetUsd" type="number" min={0} max={100000} step="any" required defaultValue={view.monthlyBudgetUsd} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ai-user-limit">{a('general.userLimit')}</Label>
                  <Input id="ai-user-limit" name="userDailyLimit" type="number" min={0} max={10000} step={1} required defaultValue={view.userDailyLimit} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ai-org-limit">{a('general.orgLimit')}</Label>
                  <Input id="ai-org-limit" name="orgDailyLimit" type="number" min={0} max={100000} step={1} required defaultValue={view.orgDailyLimit} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="ai-cutoff">{a('general.cutoff')}</Label>
                  <Input id="ai-cutoff" name="cutoffPercent" type="number" min={1} max={100} step={1} required defaultValue={Math.round(view.cutoffShare * 100)} aria-describedby="ai-cutoff-hint" />
                  <p id="ai-cutoff-hint" className="text-sm text-secondary-foreground">
                    {a('general.cutoffHint')}
                  </p>
                </div>
              </div>
              <fieldset className="flex flex-col gap-2">
                <legend className="mb-1 font-semibold">{a('general.fieldsOff')}</legend>
                <p className="text-sm text-secondary-foreground">{a('general.fieldsOffHint')}</p>
                {TRIAGE_FIELDS.map((field) => (
                  <label key={field} className="inline-flex min-h-control items-center gap-3">
                    <Checkbox name="triageFieldsOff" value={field} defaultChecked={view.triageFieldsOff.includes(field)} />
                    {a(`fields.${field}`)}
                  </label>
                ))}
              </fieldset>
            </TabForm>
          </>
        )}

        {kbAnswer && (
          <TabForm tab={tab} action={saveKbAnswerSettingsAction} testId="kb-answer-settings" title={a('kbAnswer.title')} intro={a('kbAnswer.intro')} save={a('kbAnswer.save')}>
            <div className="flex flex-col gap-1">
              <label className="inline-flex min-h-control items-center gap-3">
                <Checkbox name="enabled" defaultChecked={kbAnswer.enabled} aria-describedby="kb-answer-enabled-hint" />
                {a('kbAnswer.enabled')}
              </label>
              <p id="kb-answer-enabled-hint" className="text-sm text-secondary-foreground">
                {a('kbAnswer.enabledHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1">
              <label className="inline-flex min-h-control items-center gap-3">
                <Checkbox name="clarify" defaultChecked={kbAnswer.clarify} aria-describedby="kb-answer-clarify-hint" />
                {a('kbAnswer.clarify')}
              </label>
              <p id="kb-answer-clarify-hint" className="text-sm text-secondary-foreground">
                {a('kbAnswer.clarifyHint')}
              </p>
            </div>
            <div className="flex flex-col gap-1 tablet:max-w-sm">
              <Label htmlFor="kb-answer-budget">{a('kbAnswer.budget')}</Label>
              <Input id="kb-answer-budget" name="publicBudgetUsd" type="number" min={0} max={100000} step="any" required defaultValue={kbAnswer.publicBudgetUsd} aria-describedby="kb-answer-budget-hint" />
              <p id="kb-answer-budget-hint" className="text-sm text-secondary-foreground">
                {a('kbAnswer.budgetHint')}
              </p>
            </div>
            <p data-testid="kb-answer-spend">{a('kbAnswer.spend', { spent: money(kbAnswer.publicSpentUsd), budget: money(kbAnswer.publicBudgetUsd) })}</p>
          </TabForm>
        )}

        {candidates && (
          <TabForm tab={tab} action={saveCandidateSettingsAction} testId="candidate-settings" title={a('candidates.title')} intro={a('candidates.intro')} save={a('candidates.save')}>
            <label className="inline-flex min-h-control items-center gap-3">
              <Checkbox name="enabled" defaultChecked={candidates.enabled} />
              {a('candidates.enabled')}
            </label>
            <div className="grid gap-4 tablet:grid-cols-3">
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
            <div className="grid gap-4 tablet:grid-cols-2">
              {AI_REPLY_CHANNELS.map((channel) => (
                <div key={channel} className="flex flex-col gap-1">
                  <Label htmlFor={`reply-limit-${channel}`}>{a(`replyLimits.${channel}`)}</Label>
                  <Input id={`reply-limit-${channel}`} name={channel} type="number" min={1} max={AI_REPLY_LIMIT} step={1} required defaultValue={replyLimits[channel]} />
                </div>
              ))}
            </div>
          </TabForm>
        )}

        {spikes && (
          <TabForm tab={tab} action={saveSpikeSettingsAction} testId="spike-settings" title={a('spikes.title')} intro={a('spikes.intro')} save={a('spikes.save')}>
            <div className="grid gap-4 tablet:grid-cols-2">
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
          <div className="flex flex-col gap-1">
            <label className="inline-flex min-h-control items-center gap-3">
              <Checkbox name="readActions" defaultChecked={view.readActions} aria-describedby="ai-read-actions-hint" />
              {a('general.readActions')}
            </label>
            <p id="ai-read-actions-hint" className="text-sm text-secondary-foreground">
              {a('general.readActionsHint')}
            </p>
          </div>
            <div className="grid gap-4 tablet:grid-cols-2">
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
            {RESTRICTED_TOPICS.map((topic) => (
              <fieldset key={topic} className="flex flex-col gap-2">
                <legend className="mb-1 font-semibold">{a(`topics.names.${topic}`)}</legend>
                <div className="grid gap-2 tablet:grid-cols-3">
                  {LANGS.map((lang) => (
                    <div key={lang} className="flex flex-col gap-1">
                      <Label htmlFor={`topic-${topic}-${lang}`}>{a(`topics.langs.${lang}`)}</Label>
                      <Textarea id={`topic-${topic}-${lang}`} name={`${topic}.${lang}`} rows={4} defaultValue={view.restrictedTopics[topic][lang].join('\n')} />
                    </div>
                  ))}
                </div>
              </fieldset>
            ))}
          </TabForm>
        )}

        {tab === 'models' && (
          <TabForm tab={tab} action={saveAiModelsAction} title={a('models.title')} intro={a('models.intro')} save={a('models.save')}>
            <div className="grid gap-4 tablet:grid-cols-2">
              {AI_PURPOSES.map((purpose) => (
                <div key={purpose} className="flex flex-col gap-1">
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

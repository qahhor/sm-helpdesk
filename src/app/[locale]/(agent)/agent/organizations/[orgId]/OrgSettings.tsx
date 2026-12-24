import { getLocale, getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { listActiveModules } from '@/modules/hdr/api';
import { ORG_MODULES_HINT_DAYS, orgTicketModules } from '@/modules/hdt/api';
import { listOrgDomains, type StaffContext } from '@/modules/hdu/api';

import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { StatusLabel } from '@/ui/components/StatusLabel';
import { SectionCard } from '@/ui/components/SectionCard';
import { Select } from '@/ui/components/select';
import { setContractEndAction, setOrgAiAction, setOrgChatAction, setOrgSmartupAction, setOrgSurveyAction, setPilotAction, updateOrgSettingsAction } from './actions';
import { EmailDomains } from './EmailDomains';
import { SubmitButton } from '@/ui/components/SubmitButton';
import { Checkbox } from '@/ui/components/checkbox';

// Вкладка "Настройки" карточки организации (FR-ADM-02; решение 0306): категория клиента, AI-обработка с согласием
// (план M9, решение 10), рядом чат с поддержкой (решение 0304), пилот (план M9, решение 11), договор и срок хранения
// (ТЗ 14.6), домены почты (FR-EM-06). Видимость и права каждой формы прежние: категорию, AI, чат и договор видят care и
// admin, договор и пилот меняет администратор, пилот видят care и admin, домены видят все сотрудники.

type Org = {
  orgId: string;
  kind: string;
  category: string | null;
  isAiEnabled: boolean;
  isChatEnabled: boolean;
  isSurveyEnabled: boolean;
  aiConsentOn: string | null;
  aiConsentRef: string | null;
  contractEndsOn: string | null;
  smartupModuleIds: string[];
  smartupVersion: string | null;
};

export async function OrgSettings({ staff, org, canManage, isAdmin, pilot, list }: { list: string; staff: StaffContext; org: Org; canManage: boolean; isAdmin: boolean; pilot: boolean | null }) {
  const t = await getTranslations('agent');
  const d = await getDates();
  const domains = await listOrgDomains(staff, org.orgId);
  const hidden = <>
    <input type="hidden" name="orgId" value={org.orgId} />
    {list && <input type="hidden" name="list" value={list} />}
  </>;
  const sections = [
    ...(canManage ? [['category', t('orgs.category')], ['ai', t('orgs.ai')]] : []),
    ...(canManage && org.kind === 'client' ? [['chat', t('orgs.chat.title')], ['modules', t('orgs.smartup.title')]] : []),
    ...(pilot !== null ? [['pilot', t('orgs.pilot.title')]] : []),
    ...(canManage ? [['contract', t('orgs.contract.title')]] : []),
    ['domains', t('orgs.domains.title')],
    ...(org.kind === 'client' ? [['billing', t('orgs.record.billing')]] : []),
  ];

  return (
    <>
      <nav aria-label={t('orgs.record.options')} className="flex flex-wrap items-center gap-1 rounded-card border border-border bg-card p-2">
        {sections.map(([id, label]) => (
          <a key={id} href={'#org-' + id} className="inline-flex min-h-control-small items-center rounded-control px-2.5 text-sm font-medium text-link hover:bg-selected">{label}</a>
        ))}
        {!canManage && <span className="ms-auto px-2 text-xs text-secondary-foreground">{t('orgs.record.readOnly')}</span>}
      </nav>
      {canManage && (
        <SectionCard id="org-category" className="scroll-mt-16" title={t('orgs.settingsTitle')}>
          <form action={updateOrgSettingsAction} className="flex flex-wrap items-end gap-3">
            {hidden}
            <div className="flex min-w-0 grow basis-52 flex-col gap-1">
              <Label htmlFor="field-category">{t('orgs.categoryLabel')}</Label>
              <Select id="field-category" name="category" defaultValue={org.category ?? ''}>
                <option value="">{t('orgs.categoryNone')}</option>
                {(['A', 'B', 'C', 'D'] as const).map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </Select>
            </div>
            <SubmitButton className="h-field">
              {t('orgs.saveSettings')}
            </SubmitButton>
          </form>
        </SectionCard>
      )}

      {canManage && (
        <SectionCard id="org-ai" className="scroll-mt-16" title={t('orgs.ai')}
          action={<StatusLabel tone={org.isAiEnabled ? 'green' : 'gray'}>{t(org.isAiEnabled ? 'orgs.aiOn' : 'orgs.aiOff')}</StatusLabel>}>
          {org.isAiEnabled ? (
            <form action={setOrgAiAction} className="flex flex-col gap-3">
              {hidden}
              <input type="hidden" name="enabled" value="false" />
              <p id="org-ai-hint" className="text-sm text-secondary-foreground">
                {t('orgs.aiHint')}
              </p>
              <SubmitButton variant="secondary" className="self-start" aria-describedby="org-ai-hint">
                {t('orgs.aiDisable')}
              </SubmitButton>
            </form>
          ) : (
            <form action={setOrgAiAction} className="flex flex-col gap-4">
              {hidden}
              <input type="hidden" name="enabled" value="true" />
              <p className="text-sm text-secondary-foreground">{t('orgs.aiEnableHint')}</p>
              <div className="grid max-w-xl gap-4 tablet:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="field-consent-on">{t('orgs.aiConsentOn')}</Label>
                  <Input id="field-consent-on" name="consentOn" type="date" required />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="field-consent-ref">{t('orgs.aiConsentRef')}</Label>
                  <Input id="field-consent-ref" name="consentRef" required maxLength={200} aria-describedby="field-consent-ref-hint" />
                  <p id="field-consent-ref-hint" className="text-sm text-secondary-foreground">
                    {t('orgs.aiConsentRefHint')}
                  </p>
                </div>
              </div>
              <SubmitButton className="self-start">
                {t('orgs.aiEnable')}
              </SubmitButton>
            </form>
          )}
        </SectionCard>
      )}

      {/* Чат с поддержкой (решение 0304): включают и выключают care и admin, служебной организации его нет. */}
      {canManage && org.kind === 'client' && (
        <div data-testid="org-chat-card">
          <SectionCard id="org-chat" className="scroll-mt-16" title={t('orgs.chat.title')}
            action={<StatusLabel tone={org.isChatEnabled ? 'green' : 'gray'}>{t(org.isChatEnabled ? 'orgs.chat.on' : 'orgs.chat.off')}</StatusLabel>}>
            <form action={setOrgChatAction} className="flex flex-col gap-3">
              {hidden}
              <input type="hidden" name="enabled" value={org.isChatEnabled ? 'false' : 'true'} />
              <p id="org-chat-hint" className="text-sm text-secondary-foreground">
                {t(org.isChatEnabled ? 'orgs.chat.disableHint' : 'orgs.chat.enableHint')}
              </p>
              <SubmitButton variant={org.isChatEnabled ? 'secondary' : 'primary'} className="self-start" aria-describedby="org-chat-hint">
                {t(org.isChatEnabled ? 'orgs.chat.disable' : 'orgs.chat.enable')}
              </SubmitButton>
            </form>
          </SectionCard>
        </div>
      )}

      {/* Опрос оценки (решение 0658): организация только сужает настройку портала. */}
      {canManage && org.kind === 'client' && (
        <div data-testid="org-survey-card">
          <SectionCard id="org-survey" className="scroll-mt-16" title={t('orgs.survey.title')}
            action={<StatusLabel tone={org.isSurveyEnabled ? 'green' : 'gray'}>{t(org.isSurveyEnabled ? 'orgs.survey.on' : 'orgs.survey.off')}</StatusLabel>}>
            <form action={setOrgSurveyAction} className="flex flex-col gap-3">
              {hidden}
              <input type="hidden" name="enabled" value={org.isSurveyEnabled ? 'false' : 'true'} />
              <p id="org-survey-hint" className="text-sm text-secondary-foreground">
                {t(org.isSurveyEnabled ? 'orgs.survey.disableHint' : 'orgs.survey.enableHint')}
              </p>
              <SubmitButton variant={org.isSurveyEnabled ? 'secondary' : 'primary'} className="self-start" aria-describedby="org-survey-hint">
                {t(org.isSurveyEnabled ? 'orgs.survey.disable' : 'orgs.survey.enable')}
              </SubmitButton>
            </form>
          </SectionCard>
        </div>
      )}

      {/* Справка под клиента (план EXT1-4, KX-1, решение 0344): модули и версия Smartup, подсказка из обращений. */}
      {canManage && org.kind === 'client' && <OrgSmartup staff={staff} org={org} hidden={hidden} />}

      {pilot !== null && (
        <SectionCard id="org-pilot" className="scroll-mt-16" title={t('orgs.pilot.title')}>
          <p className="text-sm text-secondary-foreground" data-testid="org-pilot">
            {t(pilot ? 'orgs.pilot.on' : 'orgs.pilot.off')}
          </p>
          {isAdmin && (
            <form action={setPilotAction}>
              {hidden}
              <input type="hidden" name="pilot" value={pilot ? 'false' : 'true'} />
              <SubmitButton variant="secondary">
                {t(pilot ? 'orgs.pilot.unmark' : 'orgs.pilot.mark')}
              </SubmitButton>
            </form>
          )}
        </SectionCard>
      )}

      {/* Дата окончания договора (ТЗ 14.6; волна 7, T2): видят care и admin, задаёт только администратор. */}
      {canManage && (
        <div data-testid="org-contract">
          <SectionCard id="org-contract" className="scroll-mt-16" title={t('orgs.contract.title')} description={t('orgs.contract.hint')}>
            <p className="text-sm text-secondary-foreground" data-testid="org-contract-end">
              {org.contractEndsOn ? t('orgs.contract.endsOn', { date: d.date(new Date(`${org.contractEndsOn}T00:00:00Z`), 'UTC') }) : t('orgs.contract.none')}
            </p>
            {isAdmin && (
              <form action={setContractEndAction} className="flex flex-wrap items-end gap-3">
                {hidden}
                <div className="flex flex-col gap-1">
                  <Label htmlFor="field-contract-end">{t('orgs.contract.label')}</Label>
                  <Input id="field-contract-end" name="contractEndsOn" type="date" min="2000-01-01" max="2100-12-31" defaultValue={org.contractEndsOn ?? ''} />
                </div>
                <SubmitButton variant="secondary">
                  {t('orgs.contract.save')}
                </SubmitButton>
                {org.contractEndsOn && (
                  <SubmitButton name="clear" value="1" variant="ghost">
                    {t('orgs.contract.clear')}
                  </SubmitButton>
                )}
              </form>
            )}
          </SectionCard>
        </div>
      )}

      <EmailDomains list={list} orgId={org.orgId} domains={domains} canManage={canManage} />
    </>
  );
}

/** Модули и версия Smartup организации (решение 0344): care и admin; подсказка из обращений за 180 дней. */
async function OrgSmartup({ staff, org, hidden }: { staff: StaffContext; org: Org; hidden: React.ReactNode }) {
  const t = await getTranslations('agent.orgs.smartup');
  const locale = await getLocale();
  const [modules, used] = await Promise.all([listActiveModules(staff.actor, locale), orgTicketModules(staff, org.orgId)]);
  const nameOf = new Map(modules.map((m) => [m.moduleId, m.name]));
  const hint = used.filter((row) => nameOf.has(row.moduleId)).map((row) => t('hintItem', { name: nameOf.get(row.moduleId) ?? '', count: row.count }));
  const chosen = new Set(org.smartupModuleIds);
  return (
    <div data-testid="org-smartup-card">
      <SectionCard id="org-modules" className="scroll-mt-16" title={t('title')}>
        <form action={setOrgSmartupAction} className="flex flex-col gap-4">
          {hidden}
          <p id="org-smartup-text" className="text-sm text-secondary-foreground">
            {t('text')}
          </p>
          <fieldset className="flex min-w-0 flex-col gap-2" aria-describedby="org-smartup-hint">
            <legend className="mb-1 text-sm font-semibold">{t('modules')}</legend>
            {modules.length === 0 ? (
              <p className="text-sm text-secondary-foreground">{t('noModules')}</p>
            ) : (
              <div className="grid min-w-0 gap-2 tablet:grid-cols-2">
                {modules.map((m) => (
                  <label key={m.moduleId} className="flex min-h-11 min-w-0 cursor-pointer items-center gap-2 rounded-control border border-border px-3 py-2 text-sm wrap-anywhere has-checked:border-primary has-checked:bg-selected has-checked:text-selected-foreground">
                    <Checkbox name="moduleIds" value={m.moduleId} defaultChecked={chosen.has(m.moduleId)} />
                    {m.name}
                  </label>
                ))}
              </div>
            )}
            <p id="org-smartup-hint" className="text-sm text-muted-foreground" data-testid="org-smartup-hint">
              {hint.length > 0 ? t('hint', { days: ORG_MODULES_HINT_DAYS, list: hint.join(', ') }) : t('hintNone', { days: ORG_MODULES_HINT_DAYS })}
            </p>
          </fieldset>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor="org-smartup-version">{t('version')}</Label>
            <Input id="org-smartup-version" name="version" defaultValue={org.smartupVersion ?? ''} inputMode="decimal" placeholder={t('versionPlaceholder')} aria-describedby="org-smartup-version-hint" className="max-w-40" />
            <p id="org-smartup-version-hint" className="text-sm text-muted-foreground">
              {t('versionHint')}
            </p>
          </div>
          <SubmitButton className="self-start">{t('save')}</SubmitButton>
        </form>
      </SectionCard>
    </div>
  );
}

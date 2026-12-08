import { getTranslations } from 'next-intl/server';
import { getDates } from '@/i18n/dates';
import { listOrgDomains, type StaffContext } from '@/modules/hdu/api';
import { Button } from '@/ui/components/button';
import { Input } from '@/ui/components/input';
import { Label } from '@/ui/components/label';
import { SectionCard } from '@/ui/components/SectionCard';
import { Select } from '@/ui/components/select';
import { setContractEndAction, setOrgAiAction, setOrgChatAction, setPilotAction, updateOrgSettingsAction } from './actions';
import { EmailDomains } from './EmailDomains';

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
  aiConsentOn: string | null;
  aiConsentRef: string | null;
  contractEndsOn: string | null;
};

export async function OrgSettings({ staff, org, canManage, isAdmin, pilot }: { staff: StaffContext; org: Org; canManage: boolean; isAdmin: boolean; pilot: boolean | null }) {
  const t = await getTranslations('agent');
  const d = await getDates();
  const domains = await listOrgDomains(staff, org.orgId);
  const hidden = <input type="hidden" name="orgId" value={org.orgId} />;

  return (
    <>
      {canManage && (
        <SectionCard title={t('orgs.settingsTitle')}>
          <form action={updateOrgSettingsAction} className="flex flex-col gap-4">
            {hidden}
            <div className="flex max-w-md flex-col gap-1">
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
            <Button type="submit" className="self-start">
              {t('orgs.saveSettings')}
            </Button>
          </form>
        </SectionCard>
      )}

      {canManage && (
        <SectionCard title={t('orgs.ai')}>
          {org.isAiEnabled ? (
            <form action={setOrgAiAction} className="flex flex-col gap-3">
              {hidden}
              <input type="hidden" name="enabled" value="false" />
              <p id="org-ai-hint" className="text-sm text-secondary-foreground">
                {t('orgs.aiHint')}
              </p>
              <Button type="submit" variant="secondary" className="self-start" aria-describedby="org-ai-hint">
                {t('orgs.aiDisable')}
              </Button>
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
              <Button type="submit" className="self-start">
                {t('orgs.aiEnable')}
              </Button>
            </form>
          )}
        </SectionCard>
      )}

      {/* Чат с поддержкой (решение 0304): включают и выключают care и admin, служебной организации его нет. */}
      {canManage && org.kind === 'client' && (
        <div data-testid="org-chat-card">
          <SectionCard title={t('orgs.chat.title')}>
            <form action={setOrgChatAction} className="flex flex-col gap-3">
              {hidden}
              <input type="hidden" name="enabled" value={org.isChatEnabled ? 'false' : 'true'} />
              <p id="org-chat-hint" className="text-sm text-secondary-foreground">
                {t(org.isChatEnabled ? 'orgs.chat.disableHint' : 'orgs.chat.enableHint')}
              </p>
              <Button type="submit" variant={org.isChatEnabled ? 'secondary' : 'primary'} className="self-start" aria-describedby="org-chat-hint">
                {t(org.isChatEnabled ? 'orgs.chat.disable' : 'orgs.chat.enable')}
              </Button>
            </form>
          </SectionCard>
        </div>
      )}

      {pilot !== null && (
        <SectionCard title={t('orgs.pilot.title')}>
          <p className="text-sm text-secondary-foreground" data-testid="org-pilot">
            {t(pilot ? 'orgs.pilot.on' : 'orgs.pilot.off')}
          </p>
          {isAdmin && (
            <form action={setPilotAction}>
              {hidden}
              <input type="hidden" name="pilot" value={pilot ? 'false' : 'true'} />
              <Button type="submit" variant="secondary">
                {t(pilot ? 'orgs.pilot.unmark' : 'orgs.pilot.mark')}
              </Button>
            </form>
          )}
        </SectionCard>
      )}

      {/* Дата окончания договора (ТЗ 14.6; волна 7, T2): видят care и admin, задаёт только администратор. */}
      {canManage && (
        <div data-testid="org-contract">
          <SectionCard title={t('orgs.contract.title')} description={t('orgs.contract.hint')}>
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
                <Button type="submit" variant="secondary">
                  {t('orgs.contract.save')}
                </Button>
                {org.contractEndsOn && (
                  <Button type="submit" name="clear" value="1" variant="ghost">
                    {t('orgs.contract.clear')}
                  </Button>
                )}
              </form>
            )}
          </SectionCard>
        </div>
      )}

      <EmailDomains orgId={org.orgId} domains={domains} canManage={canManage} />
    </>
  );
}

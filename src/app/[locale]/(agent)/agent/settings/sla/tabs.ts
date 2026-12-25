// Подразделы экрана "Сроки и рабочее время" (план HDR2, 1.1): вкладка в адресе, ссылку на неё можно переслать.
export const SLA_PATH = '/agent/settings/sla';
export const SLA_TABS = ['terms', 'calendar', 'lines', 'reminders'] as const;
export type SlaTab = (typeof SLA_TABS)[number];

export const slaTabOf = (value: string | undefined): SlaTab => SLA_TABS.find((tab) => tab === value) ?? 'terms';
export const slaHref = (tab: SlaTab) => (tab === 'terms' ? SLA_PATH : `${SLA_PATH}?tab=${tab}`);

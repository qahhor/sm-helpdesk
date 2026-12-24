export const MAIL = '/agent/settings/mail';
export const TABS = ['support', 'oncall', 'limits'] as const;
export function mailTab(tab?: string) {
  return TABS.find(item => item === tab) ?? 'support';
}

export function splitEmails(value: string) {
  return value.toLowerCase().split(/[\s,;]+/u).filter(Boolean);
}

// Тот же выбор для подсказки в форме и для сохранения. Право и полную схему проверяет hdn.
export function addressList(addresses: string[], remove: string[], value: string, chosen: string) {
  const active = addresses.filter(address => !remove.includes(address));
  const added = value.trim().toLowerCase();
  if (added && active.includes(added)) return 'duplicate';
  if (added) active.push(added);
  if (!active.length) return 'empty';
  if (active.length > 20) return 'limit';
  if (active.length > 1 && !active.includes(chosen)) return 'choose';
  return active.map(address => ({ address, shown: active.length === 1 || address === chosen }));
}

export function tabClass(current: boolean) {
  return 'inline-flex min-h-control max-w-full items-center justify-center border-b-2 px-2 text-caption font-medium focus-visible:ring-2 focus-visible:ring-ring tablet:px-3 tablet:text-sm ' +
    (current ? 'rounded-t-control border-primary bg-selected font-semibold text-selected-foreground' : 'border-transparent text-secondary-foreground hover:bg-accent');
}

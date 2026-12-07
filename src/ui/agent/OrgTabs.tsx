import { Link } from '@/i18n/navigation';

// Вкладки карточки организации у сотрудника (веха C7, CH-07, CH-52; план C7, решение 11): "Сведения" и "Все каналы".
// Обычные ссылки с aria-current на той же странице (параметр адреса tab), работают без скриптов и с клавиатуры.

type Props = { orgId: string; current: 'details' | 'channels'; label: string; detailsLabel: string; channelsLabel: string };

export function OrgTabs({ orgId, current, label, detailsLabel, channelsLabel }: Props) {
  const tab = (key: Props['current'], href: string, text: string) => (
    <Link
      href={href}
      aria-current={current === key ? 'page' : undefined}
      data-org-tab={key}
      className={
        current === key
          ? 'inline-flex min-h-control items-center border-b-2 border-primary px-3 text-sm font-semibold text-foreground'
          : 'inline-flex min-h-control items-center border-b-2 border-transparent px-3 text-sm font-medium text-secondary-foreground hover:text-foreground'
      }
    >
      {text}
    </Link>
  );
  return (
    <nav aria-label={label} className="flex gap-1 overflow-x-auto border-b border-border">
      {tab('details', `/agent/organizations/${orgId}`, detailsLabel)}
      {tab('channels', `/agent/organizations/${orgId}?tab=channels`, channelsLabel)}
    </nav>
  );
}

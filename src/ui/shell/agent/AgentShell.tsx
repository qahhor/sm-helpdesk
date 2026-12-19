import { cookies } from 'next/headers';
import { getLocale, getTranslations } from 'next-intl/server';
import type { ReactNode } from 'react';
import type { StaffRole } from '@/modules/hdu/pref';
import { AgentHotkeys } from '@/ui/agent/AgentHotkeys';
import { KEY_HINTS_COOKIE, keyHintsCookieName, keyHintsOn } from '@/ui/key-hints';
import { AgentRoot } from './AgentRoot';
import { paletteEntries } from './nav-config';
import { staffNavIcons } from './nav-icons';
import { staffNavGroups } from './nav-view';
import { AgentSideNav } from './StaffNav';
import { TopBar } from './TopBar';

/**
 * Оболочка рабочего места сотрудника. Плотная раскладка для ноутбука: текст 14 px, строка 48 px.
 * Доступ проверяет раскладка (agent) и каждая страница (requireStaffActor). Меню пользователя
 * приходит готовым от раскладки: у витрины компонентов его нет.
 */
export async function AgentShell({
  children,
  userMenu,
  bell,
  role = null,
  kbManager = false,
  kbCandidates = false,
  clientCare = false,
}: {
  children: ReactNode;
  userMenu?: ReactNode;
  /** Колокольчик уведомлений (веха M4): у витрины компонентов его нет. */
  bell?: ReactNode;
  /** Роль сотрудника: от неё зависят пункты панели. У витрины компонентов роли нет. */
  role?: StaffRole | null;
  /** Уровень 5 хотя бы в одном пространстве базы знаний: пункт "Пространства базы знаний" (веха K0). */
  kbManager?: boolean;
  kbCandidates?: boolean;
  clientCare?: boolean;
}) {
  const t = await getTranslations('common');
  const ta = await getTranslations('agent');
  const all = await getTranslations();
  // Удержание доступно только части сотрудников. Формируем значки доступных
  // разделов на сервере, чтобы их код не загружался на каждой странице.
  const groups = staffNavGroups(all, role, { kbManager, kbCandidates, clientCare });
  // Разделы палитры команд (UX-A-02; план U1, решение 3): из того же описания, что меню (nav-config.ts), только
  // доступные роли. Раздел внутри пункта меню подписан путём "Очереди / Мои", справа название группы.
  const sections = role
    ? paletteEntries(role, { kbManager, kbCandidates, clientCare }).map((entry) => ({
        href: entry.href,
        label: entry.parentLabelKey ? `${all(entry.parentLabelKey)} / ${all(entry.labelKey)}` : all(entry.labelKey),
        group: entry.group === 'settings' ? ta('nav.settings') : ta(`nav.groups.${entry.group}`),
      }))
    : [];
  const actionKeys = ['palette.open', 'help.open', 'reply.focus', 'note.focus', 'form.complete', 'reply.sendNext', 'ticket.take', 'ticket.snooze', 'list.next', 'list.prev', 'rows.next', 'rows.prev', 'rows.toggle', 'table.refresh'];
  // Подсказки клавиш (план U2, шаг U2-4б): при обеих куках важнее __Host-, как у темы.
  const jar = await cookies();
  const keyHints = keyHintsOn(jar.get(keyHintsCookieName(true))?.value ?? jar.get(KEY_HINTS_COOKIE)?.value);
  return (
    <AgentRoot keyHints={keyHints}>
      <a
        href="#main"
        className="sr-only z-skip-link rounded-control bg-card px-4 py-3 font-semibold text-link focus:not-sr-only focus:fixed focus:start-2 focus:top-2"
      >
        {t('skipToContent')}
      </a>
      <TopBar userMenu={userMenu} bell={bell} role={role} kbManager={kbManager} kbCandidates={kbCandidates} clientCare={clientCare} />
      {role && (
        <AgentHotkeys
          locale={await getLocale()}
          sections={sections}
          labels={{
            title: ta('keys.palette.title'),
            search: ta('keys.palette.search'),
            empty: ta('keys.palette.empty'),
            close: ta('keys.palette.close'),
            list: ta('keys.palette.list'),
            openTicket: ta.raw('keys.palette.openTicket') as string,
            helpTitle: ta('keys.help.title'),
            keyNames: { ArrowDown: ta('keys.names.ArrowDown'), ArrowUp: ta('keys.names.ArrowUp') },
            actions: Object.fromEntries(actionKeys.map((key) => [key, ta(`keys.actions.${key.replace('.', '_')}`)])),
          }}
        />
      )}
      {/* Меню группы слева от 1024 px (план U2, шаг U2-3; решение 0382), справа содержимое страницы. */}
      <div className="flex w-full flex-1">
        <AgentSideNav groups={groups} icons={staffNavIcons(groups)} label={ta('nav.sideMenu')} toggle={{ expand: ta('nav.expand'), collapse: ta('nav.collapse') }} />
        <main id="main" className="mx-auto flex w-full min-w-0 max-w-dashboard flex-1 flex-col gap-4 px-4 py-4 laptop:px-6">
          {children}
        </main>
      </div>
    </AgentRoot>
  );
}

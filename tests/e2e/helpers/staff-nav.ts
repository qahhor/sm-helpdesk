import type { Page } from '@playwright/test';

// Переход в раздел рабочего места через меню, как сотрудник (план U2, шаг U2-3; решение 0352): группа ссылкой в шапке,
// затем пункт в меню группы слева. Работает от 1024 px; ниже меню группы нет, разделы в кнопке "Разделы".
// Имена точные: пункт "Знания из кода" иначе совпал бы с группой "Знания".

/** Ссылка группы в шапке. */
export const groupTab = (page: Page, group: string) => page.getByRole('navigation', { name: 'Разделы', exact: true }).getByRole('link', { name: group, exact: true });

/** Меню текущей группы слева. */
export const sideNav = (page: Page) => page.getByRole('navigation', { name: 'Меню раздела' });

/** Открыть группу в шапке и пункт в меню группы. */
export async function openStaffSection(page: Page, group: string, item: string): Promise<void> {
  await groupTab(page, group).click();
  await sideNav(page).getByRole('link', { name: item, exact: true }).click();
}

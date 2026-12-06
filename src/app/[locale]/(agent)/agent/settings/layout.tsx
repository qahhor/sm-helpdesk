import { requireStaffActor } from '@/modules/hdu/api';

// Раздел "Настройки" для администратора портала; сотрудник поддержки (care) видит в нём только "Каналы": группы
// проектов в Telegram привязывает care (веха C2, CH-24; решение 0263, уточняет решение 0019). Остальным 404.
// Проверка здесь, а не только на страницах: иначе файл loading.tsx отдал бы ответ 200 раньше страницы.
// Каждая страница всё равно проверяет роль сама: все страницы раздела, кроме "Каналов", пускают только admin.
export default async function SettingsSectionLayout({ children }: LayoutProps<'/[locale]/agent/settings'>) {
  await requireStaffActor({ roles: ['admin', 'care'] });
  return children;
}

// Открытые страницы: политика обработки данных и открытая справка. Сессию не читают, кук не получают и не ставят
// (правило линтера для группы (public), CLAUDE.md; прокси убирает заголовок cookie, решение 12 плана K3). Оболочка у
// разделов своя: legal/layout.tsx (страницы без входа) и kb/layout.tsx (справка).
export default function PublicLayout({ children }: LayoutProps<'/[locale]'>) {
  return children;
}

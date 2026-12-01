import { AuthShell } from '@/ui/shell/AuthShell';

// Тексты для всех (политика обработки данных): оболочка страниц без входа, широкая колонка для чтения.
export default function LegalLayout({ children }: LayoutProps<'/[locale]/legal'>) {
  return <AuthShell wide>{children}</AuthShell>;
}

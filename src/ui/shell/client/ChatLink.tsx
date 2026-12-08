import { MessageCircle } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { cn } from '@/ui/cn';
import { ICON_TRIGGER } from '@/ui/menu-trigger';

/**
 * Значок "Чат с поддержкой" в шапке кабинета (план U1, решение 4; решение 0302): ссылка на страницу чата, без скриптов.
 * От 600 px: на телефоне шапка 320-360 px уже занята пятью значками, там чат кнопкой на главной. Чат не включён
 * организации клиента (решение 0304): значка нет.
 */
export function ChatLink({ label, enabled }: { label: string; enabled: boolean }) {
  if (!enabled) return null;
  return (
    <Link href="/chat" aria-label={label} title={label} className={cn(ICON_TRIGGER, 'max-tablet:hidden')}>
      <MessageCircle className="size-5" aria-hidden />
    </Link>
  );
}

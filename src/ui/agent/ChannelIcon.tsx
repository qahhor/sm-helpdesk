import { FlaskConical, Globe, type LucideIcon, Mail, MessageCircle, MessagesSquare, Phone, PhoneMissed, Puzzle, Send, Smartphone, UserRound } from 'lucide-react';
import { cn } from '@/ui/cn';

// Значок канала в карточке клиента и во вкладке "Все каналы" (веха C7, CH-07, CH-52). Значок только помогает глазу:
// название канала всегда стоит рядом текстом (WCAG 1.4.1), поэтому сам значок от программ экранного доступа скрыт.
// Виды: источники обращения (hdt, TICKET_SOURCES), виды привязок человека (hdu) и звонок.

const ICONS: Record<string, LucideIcon> = {
  portal: Globe,
  widget_web: Puzzle,
  widget_mobile: Smartphone,
  email: Mail,
  staff: UserRound,
  telegram: Send,
  whatsapp: MessageCircle,
  chat: MessagesSquare,
  webchat: MessagesSquare,
  phone: Phone,
  call: Phone,
  missed: PhoneMissed,
  test: FlaskConical,
};

export function ChannelIcon({ kind, className }: { kind: string; className?: string }) {
  const Icon = ICONS[kind] ?? Globe;
  return <Icon className={cn('size-4 shrink-0 text-secondary-foreground', className)} aria-hidden data-channel-icon={kind} />;
}

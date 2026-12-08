import { AppWindow, FlaskConical, Globe, Mail, MessageCircle, MessagesSquare, Phone, Send, Smartphone, UserCog, type LucideIcon } from 'lucide-react';
import type { ChannelIcon as ChannelIconKind } from '@/modules/hdt/api';

// Значок канала у сообщения в ленте сотрудника (веха CA, поток Б, задача Б1; CH-53; решение 0296, ответ 5). Набор
// значков проекта (lucide-react), размер шкалой Tailwind, цвет токеном. Подпись при наведении и для экранного диктора
// из messages (agent.ticket.channelIcon). Клиент значков не видит: компонент есть только на странице сотрудника.

const ICONS: Record<ChannelIconKind, LucideIcon> = {
  portal: Globe,
  widget_web: AppWindow,
  widget_mobile: Smartphone,
  email: Mail,
  telegram: Send,
  whatsapp: MessageCircle,
  chat: MessagesSquare,
  phone: Phone,
  staff: UserCog,
  test: FlaskConical,
};

export function ChannelIcon({ kind, label }: { kind: ChannelIconKind; label: string }) {
  const Icon = ICONS[kind];
  return (
    <span role="img" aria-label={label} title={label} data-channel={kind} className="inline-flex shrink-0 items-center text-secondary-foreground">
      <Icon className="size-4" aria-hidden />
    </span>
  );
}

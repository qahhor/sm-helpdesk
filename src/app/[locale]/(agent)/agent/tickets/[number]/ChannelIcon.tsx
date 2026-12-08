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

/**
 * name: короткое видимое название канала мелким текстом рядом со значком (зрячий с клавиатуры или касанием видит канал без
 * наведения; проверка 08.12.2026). label: подпись для экранного диктора, видимый текст внутри role="img" он не читает дважды.
 */
export function ChannelIcon({ kind, name, label }: { kind: ChannelIconKind; name: string; label: string }) {
  const Icon = ICONS[kind];
  return (
    <span role="img" aria-label={label} title={label} data-channel={kind} className="inline-flex shrink-0 items-center gap-1 text-secondary-foreground">
      <Icon className="size-4" aria-hidden />
      <span className="text-xs">{name}</span>
    </span>
  );
}

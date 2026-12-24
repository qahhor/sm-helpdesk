import { Globe, List, MessageCircle, Mic, Phone, Send, Users } from 'lucide-react';
import { SectionTitle } from '@/ui/components/typography';
import type { ChannelTab } from './tabs';

export const channelIcons = { accounts: List, telegram: Send, groups: Users, whatsapp: MessageCircle, site: Globe, telephony: Phone, recording: Mic };

export function ChannelHeading({ tab, title, id }: { tab: ChannelTab; title: string; id?: string }) {
  const Icon = channelIcons[tab];
  return (
    <SectionTitle id={id} className="flex min-w-0 scroll-mt-header items-center gap-2 wrap-anywhere">
      <span className="inline-flex size-8 shrink-0 items-center justify-center rounded-control bg-selected text-selected-foreground">
        <Icon className="size-4" aria-hidden />
      </span>
      {title}
    </SectionTitle>
  );
}

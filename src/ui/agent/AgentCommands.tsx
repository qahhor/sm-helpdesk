'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo } from 'react';
import { type Command, useScreenCommands } from '@/ui/hotkeys/bus';
import { HOTKEYS } from '@/ui/hotkeys/registry';
import { CommandPalette } from './CommandPalette';
import { ShortcutsHelp } from './ShortcutsHelp';
import { ticketPath } from '@/lib/ticket-ref';

import type { AgentHotkeysLabels } from './AgentHotkeys';

type Props = { locale: string; sections: { label: string; href: string; group: string }[]; labels: AgentHotkeysLabels; palette: boolean; help: boolean; setPalette(open: boolean): void; setHelp(open: boolean): void };

export default function AgentCommands({ locale, sections, labels, palette, help, setPalette, setHelp }: Props) {
  const router = useRouter();
  const screen = useScreenCommands();
  const go = useCallback((href: string) => router.push(`/${locale}${href}`), [router, locale]);
  const commands = useMemo<Command[]>(
    () => [...screen, ...sections.map((s) => ({ id: `section-${s.href}`, group: s.group, label: s.label, run: () => go(s.href) }))],
    [screen, sections, go],
  );
  const helpItems = useMemo(
    () =>
      HOTKEYS.filter((h) => labels.actions[h.action]).map((h) => ({
        keys: h.keys
          .split('+')
          .map((key) => labels.keyNames[key] ?? key)
          .join('+'),
        label: labels.actions[h.action] as string,
      })),
    [labels.actions, labels.keyNames],
  );

  return (
    <>
      {palette && <CommandPalette
        open={palette}
        locale={locale}
        go={go}
        onOpenChange={setPalette}
        commands={commands}
        openTicket={(number) => go(ticketPath(number))}
        openTicketLabel={labels.openTicket}
        labels={labels}
      />}
      <ShortcutsHelp open={help} onOpenChange={setHelp} items={helpItems} title={labels.helpTitle} close={labels.close} />
    </>
  );
}

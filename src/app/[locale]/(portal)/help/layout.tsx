import type { ReactNode } from 'react';
import { requireClientActor } from '@/modules/hdu/api';
import { HelpJourney } from './_reader/HelpJourney';

export default async function HelpLayout({ children }: { children: ReactNode }) {
  const { actor } = await requireClientActor();
  return <HelpJourney key={`${actor.userId}:${actor.orgId}`}>{children}</HelpJourney>;
}

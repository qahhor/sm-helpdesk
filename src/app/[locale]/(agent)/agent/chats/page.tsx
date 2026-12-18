import { localizedTitle } from '@/i18n/page-metadata';
import { requireStaffActor } from '@/modules/hdu/api';
import { ChatPanel } from './ChatPanel';
import { chatLocation } from './inbox';

export const generateMetadata = localizedTitle('agent.chats.title');

export default async function ChatsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const staff = await requireStaffActor({ roles: ['agent_l1', 'agent_l2', 'care', 'admin', 'sales'] });
  return <ChatPanel staff={staff} location={chatLocation(await searchParams)} />;
}

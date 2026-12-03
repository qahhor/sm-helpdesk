import 'server-only';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { queueActionHref } from '@/modules/hdt/api';

export async function ticketRequestPath(): Promise<string> {
  return (await headers()).get('x-hub-path') ?? '';
}

export async function redirectAfterTicketAction(target: string): Promise<never> {
  redirect(queueActionHref(target, await ticketRequestPath()));
}

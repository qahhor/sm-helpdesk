'use server';

import { revalidatePath } from 'next/cache';
import { getLocale } from 'next-intl/server';
import { requireClientActor } from '@/modules/hdu/api';
import { markReleaseRead, setReleaseSubscription } from '@/modules/hdk/api/release-reader';

export async function changeSubscription(subscribed: boolean) {
  await setReleaseSubscription(await requireClientActor(), { subscribed });
  revalidatePath(`/${await getLocale()}/help/releases`);
}

export async function openedRelease(version: string) {
  await markReleaseRead(await requireClientActor(), { version });
  revalidatePath(`/${await getLocale()}/help/releases`);
}

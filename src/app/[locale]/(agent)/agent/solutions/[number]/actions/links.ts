'use server';

import { isHdkError } from '@/modules/hdk/api/errors';
import { linkReport, type LinkCheckRow, requestLinkCheck } from '@/modules/hdk/api/link-checks';
import { requireStaffActor } from '@/modules/hdu/api';

// "Проверить ссылки" (веха K5, задача 12; UX-W-19, решение 18 плана K5): права (автор), версию и очередь проверяет
// модуль hdk; итог кодом. Итоги панель опрашивает сама, без обновления страницы (решение 0244, U-I2).

/** Строка итога для панели: время проверки строкой ISO (данные действия только простые). */
export type LinkRowView = Omit<LinkCheckRow, 'checkedOn'> & { checkedOn: string };

export async function requestLinkCheckAction(input: { number: number; locale: string; versionId: string }): Promise<{ ok: boolean }> {
  const staff = await requireStaffActor();
  try {
    await requestLinkCheck(staff, input);
    return { ok: true };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false };
  }
}

export async function linkReportAction(input: { number: number; locale: string; versionId: string }): Promise<{ ok: true; rows: LinkRowView[] } | { ok: false }> {
  const staff = await requireStaffActor();
  try {
    const rows = await linkReport(staff, input);
    return { ok: true, rows: rows.map((row) => ({ ...row, checkedOn: row.checkedOn.toISOString() })) };
  } catch (error) {
    if (!isHdkError(error)) throw error;
    return { ok: false };
  }
}

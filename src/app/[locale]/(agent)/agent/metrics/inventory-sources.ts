import 'server-only';
import { hdkInventory } from '@/modules/hdk/api/inventory';
import { hdrInventory } from '@/modules/hdr/api/inventory';
import { hdwInventory } from '@/modules/hdw/api/inventory';
import { hdhInventory } from '@/modules/hdh/api/inventory';
import { hdpInventory } from '@/modules/hdp/api/inventory';

// Модули предоставляют выборки через свой API. Набор источников задаёт сервер, клиент выбирает только вид.
export const inventorySources = {
  ...hdkInventory,
  ...hdrInventory,
  ...hdwInventory,
  ...hdhInventory,
  ...hdpInventory,
} as const;

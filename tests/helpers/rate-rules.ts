import { RATE_RULES as hdc } from '@/modules/hdc/api/rate-rules';
import { RATE_RULES as hdu } from '@/modules/hdu/api/rate-rules';
import { RATE_RULES as hdt } from '@/modules/hdt/api/rate-rules';
import { RATE_RULES as hdw } from '@/modules/hdw/api/rate-rules';
import { RATE_RULES as hdh } from '@/modules/hdh/api/rate-rules';
import { RATE_RULES as hdk } from '@/modules/hdk/api/rate-rules';
import { RATE_RULES as hda } from '@/modules/hda/api/rate-rules';
import { RATE_RULES as hdi } from '@/modules/hdi/api/rate-rules';
import { RATE_RULES as hdp } from '@/modules/hdp/api/rate-rules';

/** Пределы частоты каждого модуля (решение 0672). */
export const MODULE_RATE_RULES = { hdc, hdu, hdt, hdw, hdh, hdk, hda, hdi, hdp };

/** Пределы всех модулей одним объектом: тест берёт предел по имени и не зависит от того, чей он. */
export const RATE_RULES = { ...hdc, ...hdu, ...hdt, ...hdw, ...hdh, ...hdk, ...hda, ...hdi, ...hdp };

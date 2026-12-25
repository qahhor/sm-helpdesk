import 'server-only';
import { HDA_AUDIT_ACTIONS } from '@/modules/hda/api/audit-actions';
import { HDC_AUDIT_ACTIONS } from '@/modules/hdc/api/audit-actions';
import { HDH_AUDIT_ACTIONS } from '@/modules/hdh/api/audit-actions';
import { HDI_AUDIT_ACTIONS } from '@/modules/hdi/api/audit-actions';
import { HDK_AUDIT_ACTIONS } from '@/modules/hdk/api/audit-actions';
import { HDN_AUDIT_ACTIONS } from '@/modules/hdn/api/audit-actions';
import { HDP_AUDIT_ACTIONS } from '@/modules/hdp/api/audit-actions';
import { HDR_AUDIT_ACTIONS } from '@/modules/hdr/api/audit-actions';
import { HDT_AUDIT_ACTIONS } from '@/modules/hdt/api/audit-actions';
import { HDU_AUDIT_ACTIONS } from '@/modules/hdu/api/audit-actions';
import { HDW_AUDIT_ACTIONS } from '@/modules/hdw/api/audit-actions';

// Перечень действий журнала аудита портала (план HDC2, 2.3; решение 0672): сводит описания модулей, как
// src/settings-registry.ts сводит настройки. Закрытый: запись с другим действием writeAudit отклоняет. Новое действие
// добавляет модуль, который его пишет, в свой api/audit-actions.ts, с подписью в messages
// (agent.settings.audit.actions). Файлы перечней ничего не импортируют, поэтому журнал в hdc читает этот файл без цикла.
export const AUDIT_ACTIONS = [
  ...HDC_AUDIT_ACTIONS,
  ...HDU_AUDIT_ACTIONS,
  ...HDN_AUDIT_ACTIONS,
  ...HDR_AUDIT_ACTIONS,
  ...HDT_AUDIT_ACTIONS,
  ...HDW_AUDIT_ACTIONS,
  ...HDH_AUDIT_ACTIONS,
  ...HDK_AUDIT_ACTIONS,
  ...HDA_AUDIT_ACTIONS,
  ...HDI_AUDIT_ACTIONS,
  ...HDP_AUDIT_ACTIONS,
] as const;

export type AuditAction = (typeof AUDIT_ACTIONS)[number];

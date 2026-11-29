import type { VersionState } from '@/modules/hdk/api/constants';
import type { StatusTone } from '@/ui/components/StatusLabel';

// Тон метки состояния версии (веха K2, ТЗ 18.7): на проверке синий, утверждена и запланирована бирюзовые, опубликована
// зелёная, отклонена опасность. Состояние всегда названо текстом, цвет только дополняет (WCAG 1.4.1).
export const STATE_TONE: Record<VersionState, StatusTone> = {
  draft: 'gray',
  in_review: 'blue',
  approved: 'teal',
  scheduled: 'teal',
  published: 'green',
  superseded: 'gray',
  rejected: 'danger',
};

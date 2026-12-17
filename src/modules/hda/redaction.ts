import type { OrgAiProfile } from '@/modules/hdu/api/orgs';
import type { Redaction } from './assemble';

// Модуль hda: что вырезать из текста перед моделью, по профилю организации (ТЗ 14.3; HDA1, часть В, решение 0564).
// Раньше каждая цель собирала это сама в десяти местах, и черновик решения делил имена на слова, а первая линия нет.

/**
 * Имена клиентской стороны (люди переписки, участники организации и их каналы связи), сотрудников (люди переписки и все
 * сотрудники портала) и название с ИНН организации. На слова имена делит redactionTerms при сборке.
 */
export function redactionOf(profile: OrgAiProfile): Redaction {
  const side = (staff: boolean) => profile.people.filter((p) => p.isStaff === staff).map((p) => p.name);
  return {
    clientNames: [...side(false), ...profile.memberNames],
    wholeNames: profile.channelNames,
    staffNames: [...side(true), ...profile.staffNames],
    orgTerms: [profile.name, ...(profile.inn ? [profile.inn] : [])],
  };
}

/** Перевод идеи (HDA2, К5): то же, что у остальных целей, и имя автора идеи на клиентской стороне. */
export function ideaRedaction(profile: OrgAiProfile, authorName: string): Redaction {
  const base = redactionOf(profile);
  return { ...base, clientNames: [authorName, ...base.clientNames] };
}

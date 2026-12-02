import { SECTION_DEPTH_MAX } from '@/modules/hdk/api/constants';

// Допустимые родители раздела (веха K0, задача 5; проверка K0, F4): экран не предлагает родителя, под которым раздел
// оказался бы глубже трёх уровней, и не предлагает сам раздел и вложенные в него. Глубину всё равно проверяет база.
// Общий код сервера (форма "Новый раздел") и клиента (форма открытого раздела, решение 0244, часть 4).

export type TreeItem = { sectionId: string; parentId: string | null; depth: number };

/** Высота поддерева раздела: 1 у раздела без вложенных. */
function heightOf(sections: readonly TreeItem[], sectionId: string): number {
  const children = sections.filter((s) => s.parentId === sectionId);
  return 1 + Math.max(0, ...children.map((child) => heightOf(sections, child.sectionId)));
}

/** Раздел и все вложенные в него: под них раздел перенести нельзя. */
function subtreeOf(sections: readonly TreeItem[], sectionId: string): Set<string> {
  const out = new Set([sectionId]);
  for (const s of sections) if (s.parentId && out.has(s.parentId)) out.add(s.sectionId);
  // Разделы идут деревом (родитель раньше вложенных), поэтому одного прохода достаточно.
  return out;
}

/** Разделы, под которые можно положить раздел sectionId; null: новый раздел без вложенных. */
export function parentsFor<T extends TreeItem>(sections: readonly T[], sectionId: string | null): T[] {
  const height = sectionId ? heightOf(sections, sectionId) : 1;
  const blocked = sectionId ? subtreeOf(sections, sectionId) : new Set<string>();
  return sections.filter((s) => !blocked.has(s.sectionId) && s.depth + height <= SECTION_DEPTH_MAX);
}

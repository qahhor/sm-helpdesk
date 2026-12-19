import {
  BookMarked,
  BookOpen,
  Bot,
  Building2,
  HeartHandshake,
  ChartColumn,
  Circle,
  CodeXml,
  FilePlus2,
  GitBranch,
  Lightbulb,
  ListChecks,
  ListTodo,
  type LucideIcon,
  Megaphone,
  MessageCircle,
  Newspaper,
  Phone,
  Rocket,
  Sparkles,
  TriangleAlert,
} from 'lucide-react';
import { createElement, type ReactNode } from 'react';
import type { StaffNavGroup } from './StaffNav';

/** Значки пунктов меню группы рабочего места (план U2, шаг U2-3; решение 0382): lucide, по ключу пункта из nav-config.ts. */
export const STAFF_NAV_ICONS: Record<string, LucideIcon> = {
  queues: ListTodo,
  newTicket: FilePlus2,
  playbooks: BookMarked,
  chats: MessageCircle,
  calls: Phone,
  kb: BookOpen,
  kbTasks: ListChecks,
  candidates: Sparkles,
  problems: TriangleAlert,
  devTasks: GitBranch,
  codeKnowledge: CodeXml,
  releases: Rocket,
  organizations: Building2,
  clientCare: HeartHandshake,
  ideas: Lightbulb,
  announcements: Megaphone,
  metrics: ChartColumn,
  digests: Newspaper,
  aiReview: Bot,
};

/** Формируем только значки разделов, доступных сотруднику. */
export function staffNavIcons(groups: readonly StaffNavGroup[]): Record<string, ReactNode> {
  const icons: Record<string, ReactNode> = {};
  for (const group of groups) {
    for (const { key } of group.items) {
      icons[key] = createElement(STAFF_NAV_ICONS[key] ?? Circle, { className: 'size-4.5 shrink-0', 'aria-hidden': true });
    }
  }
  return icons;
}

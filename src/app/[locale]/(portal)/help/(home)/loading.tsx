import { HelpSkeleton } from '../../loading-views';

// Главная справки загружается (решение 0306). Группа (home): разделы, статьи и выпуски со своим кодом 404 вне границы.
export default function Loading() {
  return <HelpSkeleton />;
}

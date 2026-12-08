import { HomeSkeleton } from '../loading-views';

// Главная кабинета загружается (решение 0306): заготовка двух колонок без скриптов. Группа (home): граница загрузки
// стоит только над главной, остальные страницы кабинета и их код 404 она не накрывает.
export default function Loading() {
  return <HomeSkeleton />;
}

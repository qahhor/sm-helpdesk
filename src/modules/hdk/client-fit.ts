import { ORG_MODULE_BOOST } from './pref';

// Справка под клиента (план EXT1-4, шаг 4a, KX-1; решение 0344). Чистые функции без базы: множитель статей модулей
// организации клиента и пометка версии Smartup статьи относительно версии клиента.

/** Модули и версия Smartup организации клиента (hdu_organizations, решение 0344). */
export type ClientFit = { moduleIds: readonly string[]; version: string | null };

/** Как статья подходит версии клиента: yours (статья для его версии или старше), newer (для более новой версии). */
export type VersionFit = 'yours' | 'newer';

/** Множитель оценки статьи: статьи модулей организации выше, остальные как были. Ничего не скрывается. */
export function orgModuleBoost(moduleId: string | null, fit: ClientFit | null): number {
  return fit !== null && moduleId !== null && fit.moduleIds.includes(moduleId) ? ORG_MODULE_BOOST : 1;
}

/** Версия вида 5.12 или 5.12.3 как список чисел; неверная: null. */
function parts(version: string): number[] | null {
  if (!/^[0-9]{1,2}\.[0-9]{1,3}(\.[0-9]{1,4})?$/.test(version)) return null;
  return version.split('.').map(Number);
}

/** Сравнение версий: отрицательное, если a старше b. Недостающая часть считается нулём (5.2 равно 5.2.0). */
export function compareVersions(a: string, b: string): number | null {
  const left = parts(a);
  const right = parts(b);
  if (!left || !right) return null;
  for (let i = 0; i < 3; i++) {
    const diff = (left[i] ?? 0) - (right[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/** Пометка версии статьи для клиента: версии статьи или клиента нет, либо она неверная: null. */
export function versionFit(articleVersion: string | null, fit: ClientFit | null): VersionFit | null {
  if (!articleVersion || !fit?.version) return null;
  const diff = compareVersions(articleVersion, fit.version);
  if (diff === null) return null;
  return diff <= 0 ? 'yours' : 'newer';
}

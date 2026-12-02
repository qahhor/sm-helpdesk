import { dbRows } from './db';

// Проверка качества Claude в браузерных тестах (веха K5, поток В, задача 10): настройку kb.ai_authoring_enabled
// включают kb-quality.spec.ts и шаг 3 kb-sk1.spec.ts и не выключают: файлы идут параллельно, выключение одним ломало
// бы другой. Модель в прогоне только заглушка (AI_STUB=1).

export async function enableQualityCheck(): Promise<void> {
  await dbRows(`insert into hdc_settings (code, value) values ('kb.ai_authoring_enabled', 'true'::jsonb) on conflict (code) do update set value = excluded.value`);
}

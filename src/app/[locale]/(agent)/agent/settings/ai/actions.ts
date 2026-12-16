'use server';

import { redirect } from 'next/navigation';
import { getLocale } from 'next-intl/server';
import { AI_PURPOSES, AI_REPLY_CHANNELS, RESTRICTED_TOPICS } from '@/modules/hda/api/constants';
import { isHdaError, liftAiCutoff, saveAiModels, saveAiReplyLimits, saveAiSettings, saveCandidateSettings, saveKbAnswerSettings, saveRestrictedTopics } from '@/modules/hda/api/settings';
import { liftTriageFieldOff } from '@/modules/hda/api/triage';
import { saveSpikeSettings } from '@/modules/hda/api/agent-jobs';
import { requireStaffActor } from '@/modules/hdu/api';
import { aiTabOf } from './tabs';

// Раздел "AI-помощник" настроек (план M5b, задача 1; FR-ADM-09, FR-AI-17). Права, свежий вход и значения проверяет
// модуль hda, итог показывается кодом в адресе страницы.

async function run(done: string, fn: () => Promise<string | void>): Promise<void> {
  const page = `/${await getLocale()}/agent/settings/ai`;
  let result: string | void;
  try {
    result = await fn();
  } catch (error) {
    if (!isHdaError(error)) throw error;
    // Ошибка возвращает на ту же вкладку, где сохраняли (HDA1, часть Е, находка У1), а не на "Основное".
    redirect(`${page}?tab=${aiTabOf(undefined, done)}&error=${error.code}`);
  }
  redirect(`${page}?done=${result ?? done}`);
}

export async function saveAiSettingsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('saved', () =>
    saveAiSettings(staff, {
      ...(form.get('enabled') ? { enabled: 'on' } : {}),
      ...(form.get('triageEnabled') ? { triageEnabled: 'on' } : {}),
      ...(form.get('newOrgDefault') ? { newOrgDefault: 'on' } : {}),
      minScore: String(form.get('minScore') ?? ''),
      monthlyBudgetUsd: String(form.get('monthlyBudgetUsd') ?? ''),
      userDailyLimit: String(form.get('userDailyLimit') ?? ''),
      orgDailyLimit: String(form.get('orgDailyLimit') ?? ''),
      cutoffPercent: String(form.get('cutoffPercent') ?? ''),
      triageFieldsOff: form.getAll('triageFieldsOff').map(String),
      ...(form.get('freeMode') ? { freeMode: String(form.get('freeMode')) } : {}),
      ...(form.get('readActions') ? { readActions: 'on' } : {}),
    }),
  );
}

export async function saveAiModelsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('models', async () => {
    const { changed } = await saveAiModels(staff, Object.fromEntries(AI_PURPOSES.map((p) => [p, String(form.get(p) ?? '')])));
    return changed ? 'models_changed' : 'models';
  });
}

export async function liftAiCutoffAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('lifted', () => liftAiCutoff(staff, { cutoffId: String(form.get('cutoffId') ?? '') }));
}

/** Обязательные темы со списками слов по языкам (план M5b, задача 2, решение 17). */
export async function saveRestrictedTopicsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  const fields = RESTRICTED_TOPICS.flatMap((topic) => (['ru', 'uz', 'en'] as const).map((lang) => [`${topic}.${lang}`, String(form.get(`${topic}.${lang}`) ?? '')] as const));
  await run('topics', () => saveRestrictedTopics(staff, Object.fromEntries(fields)));
}

/** Включить обратно поле разбора, отключённое ночной задачей (план M5b, задача 7; FR-TRI-04). */
export async function liftTriageFieldOffAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('field_on', () => liftTriageFieldOff(staff, { offId: String(form.get('offId') ?? '') }));
}

/** Кандидаты в решения (план M5c, задача 9): выключатель, дневной предел, пороги склейки в процентах. */
export async function saveCandidateSettingsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('candidates', () =>
    saveCandidateSettings(staff, {
      ...(form.get('enabled') ? { enabled: 'on' } : {}),
      dailyLimit: String(form.get('dailyLimit') ?? ''),
      publishedPercent: String(form.get('publishedPercent') ?? ''),
      mergePercent: String(form.get('mergePercent') ?? ''),
    }),
  );
}

/** Порог и окно всплеска сигнатуры (веха M8b, задача 8, решение 25). */
export async function saveSpikeSettingsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('spikes', () => saveSpikeSettings(staff, { orgCount: String(form.get('orgCount') ?? ''), windowMinutes: String(form.get('windowMinutes') ?? '') }));
}

/** Ответ AI по справке (веха K4, поток Д; решение 0238): включение и месячный предел расходов посетителей. */
export async function saveKbAnswerSettingsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('kb_answer', () =>
    saveKbAnswerSettings(staff, {
      ...(form.get('enabled') ? { enabled: 'on' } : {}),
      ...(form.get('clarify') ? { clarify: 'on' } : {}),
      publicBudgetUsd: String(form.get('publicBudgetUsd') ?? ''),
    }),
  );
}

/** Предел ответов Теза по виду канала (веха C4, ТЗ 19.10). */
export async function saveAiReplyLimitsAction(form: FormData): Promise<void> {
  const staff = await requireStaffActor({ roles: ['admin'] });
  await run('replyLimits', () => saveAiReplyLimits(staff, Object.fromEntries(AI_REPLY_CHANNELS.map((c) => [c, String(form.get(c) ?? '')]))));
}

import 'server-only';
import { contactLabEnabled, selector, trainingScenario, type ProcessFacts } from '@/modules/hda/api/contact-training';
import { readSettings, type StaffContext } from '@/modules/hdc/api';
import { invalid } from '../contacts';
import { trainingLab } from '../contact-training';
import { HdtError } from '../error';
import { contactAccess } from './contacts';

export { contactLabEnabled, selector, trainingScenario };
export type { ProcessFacts };
export const versionFor = (key: { fixture?: unknown }) => key.fixture ? 'local-dialogue-v1' : 'local-v3';

async function enabled(phone: boolean) {
  const flags = await readSettings(['cc1.analysis', 'cc1.transcription']);
  return flags.get('cc1.analysis') === true && (!phone || flags.get('cc1.transcription') === true);
}

/** Стенд Р7 принимает только ключ встроенного примера. Ответы создаёт локальная заглушка. */
export async function trainingExample(ctx: StaffContext, input: unknown) {
  if (!contactLabEnabled() || !(await contactAccess(ctx)).manager) throw new HdtError('forbidden');
  return runTrainingExample(input);
}

export async function runTrainingExample(input: unknown, facts?: ProcessFacts) {
  if (!contactLabEnabled()) throw new HdtError('forbidden');
  const parsed = selector.safeParse(input);
  if (!parsed.success) invalid();
  const { channel } = parsed.data;
  const phone = channel === 'phone';
  if (!(await enabled(phone))) return { status: 'disabled' } as const;
  const { sample, manual, analyse } = trainingScenario(parsed.data, facts);
  const run = trainingLab(() => true, versionFor(parsed.data), analyse, { maxRuns: 1 });
  try {
    const result = await run(sample);
    if (!(await enabled(phone))) return { status: 'disabled' } as const;
    if (result.status === 'manual' && 'reason' in result) return result;
    if (manual) return { status: 'manual', ...manual } as const;
    return result;
  } finally {
    run.clear();
  }
}

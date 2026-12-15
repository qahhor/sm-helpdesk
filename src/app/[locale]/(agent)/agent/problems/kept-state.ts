import { HDP_ERROR_CODES, type HdpError, PUBLIC_FINDING_KINDS } from '@/modules/hdp/api';

// Состояние формы модуля hdp (план HDP1, часть Б, У1): ошибка у формы, ввод остаётся в полях. Найденные куски текста
// идут в состояние формы, а не в адрес страницы: их видит только автор текста, и в журнал браузера они не попадают.

export type KeptState = {
  error: string | null;
  findings: { label: string; text: string }[];
  /** Истёкший вход: форма показывает ссылку "Войти заново". */
  reauth: boolean;
  /** Итог действия, который нужно показать у формы без перехода (привязка предложенных). */
  note?: string | null;
};

type Translate = (key: string, values?: Record<string, string>) => string;

const known = (kind: string) => (PUBLIC_FINDING_KINDS as readonly string[]).includes(kind);

/** Отказ модуля в состояние формы; t: переводы agent.problems (errors и findings). */
export function keptFailure(error: Pick<HdpError, 'code' | 'findings'>, t: Translate): KeptState {
  const code = (HDP_ERROR_CODES as readonly string[]).includes(error.code) ? error.code : 'forbidden';
  const kinds = [...new Set(error.findings.map((f) => f.kind))]
    .filter(known)
    .map((kind) => t(`findings.${kind}`))
    .join(', ');
  return {
    error: t(`errors.${code}`, { kinds }),
    findings: error.findings.map((f) => ({ label: known(f.kind) ? t(`findings.${f.kind}`) : '', text: f.text })),
    reauth: code === 'stale_session',
  };
}

import { test } from '@playwright/test';
import { startSrch1Run } from '../../perf/srch1-manifest';

/** Одна попытка Playwright, включая пропуск или повтор. Не пишем параметры входа и текст исключения. */
export function srch1Journal(kind: 'browser' | 'http') {
  let identity: ReturnType<typeof startSrch1Run> | undefined;
  const completed: object[] = [];
  const settings = {
    clock: process.env.SRCH1_CLOCK === 'worker' ? 'worker' : 'timer',
    load: process.env.SRCH1_HTTP_LOAD === '1',
    details: process.env.PERF_SUGGEST_DETAILS === '1',
  };
  test.beforeEach(() => {
    identity = undefined;
    completed.length = 0;
    identity = startSrch1Run(kind);
  });
  test.afterEach(({}, info) => {
    let unchanged = false;
    try {
      if (!identity) return;
      const current = startSrch1Run(kind);
      unchanged = identity.revision === current.revision && identity.build === current.build &&
        identity.buildId === current.buildId && (!process.env.SRCH1_SERIES_FILE || identity.series === current.series);
      if (!unchanged) throw new Error('Серия, исходники или сборка SRCH1 изменились во время проверки');
    } finally {
      console.log('SRCH1_MANIFEST', JSON.stringify({
        ...identity, kind, settings, test: info.title, project: info.project.name, retry: info.retry,
        status: info.status, pass: unchanged && info.status === 'passed', completed, unchanged, ended: new Date().toISOString(),
      }));
    }
  });
  return (report: Record<string, unknown>, exitCode: number | null, expectedStatus: number | 'measure') => {
    const { profile, rps, parallel, quotaProbe, count, ok } = report;
    completed.push({ profile, rps, parallel, quotaProbe, count, ok, exitCode, expectedStatus });
    console.log(JSON.stringify({
      ...report, exitCode, expectedStatus, series: identity?.series, run: identity?.run, buildId: identity?.buildId, clock: settings.clock,
    }));
  };
}

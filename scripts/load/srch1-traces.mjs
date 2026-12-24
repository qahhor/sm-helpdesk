/**
 * Playwright связывает два журнала локально после замера. В журнале сервера есть
 * также контрольные вызовы, поэтому порядок строк и их общее число не показатель.
 * @template {{id: string, outcome: string}} T
 * @param {T[]} calls
 * @param {string} text
 */
export function linkWidgetTraces(calls, text) {
  const clients = Map.groupBy(calls, call => call.id);
  const rows = text.split('\n').filter(Boolean).map(line => JSON.parse(line));
  const server = Map.groupBy(rows, row => row.id);
  let incomplete = 0;
  const traces = calls.map(call => {
    const matches = server.get(call.id);
    const one = matches?.length === 1 && clients.get(call.id)?.length === 1;
    const stages = one ? matches[0].stages : null;
    const required = ['authorize', 'rateLimits'];
    if (call.outcome !== 'limited') required.push('parallel', 'hybridSearchTx', 'noteSuggestOutcome');
    if (call.outcome === 'useful') required.push('noteShown');
    const serverMs = Object.fromEntries(required.filter(name => Number.isFinite(stages?.[name]) && stages[name] >= 0)
      .map(name => [name, stages[name]]));
    if (Object.keys(serverMs).length !== required.length ||
        (call.outcome !== 'useful' && stages?.noteShown !== undefined) ||
        (call.outcome === 'limited' && (stages?.parallel !== undefined || stages?.noteSuggestOutcome !== undefined))) incomplete++;
    return { ...call, serverMs };
  });
  return { traces, incomplete };
}

// Только штатные HTTP-маршруты поиска. Серверные действия портала проверяются из браузера.
export const profiles = {
  widget: { token: true, max: 500, userLimit: 30, orgLimit: 600 },
  tickets: { token: true, max: 100, userLimit: 30, orgLimit: 300 },
  'kb-widget': { token: true, max: 200, userLimit: 30 },
  'kb-portal': { max: 200, userLimit: 30 },
  ideas: { max: 500, userLimit: 30 },
  palette: { max: 80, userLimit: 60 },
};
const kinds = ['tickets', 'organizations', 'people', 'articles', 'ideas', 'problems', 'tasks', 'contacts'];
const modes = ['words', 'hybrid'];
const ideaStatuses = ['open', 'shortlisted', 'selected', 'in_development', 'released'];

export function validQueries(profile, data) {
  if (data.expectMode !== undefined && (!profile.startsWith('kb-') || !modes.includes(data.expectMode))) return false;
  if (data.expectBasic !== undefined && (profile !== 'tickets' || typeof data.expectBasic !== 'boolean')) return false;
  if (profile === 'palette') {
    // Ожидаемые группы берутся из контрольного вызова под той же ролью.
    const groups = data.groups;
    if (!Array.isArray(groups) || !groups.length || !groups.every(kind => kinds.includes(kind)) || new Set(groups).size !== groups.length) return false;
    if (data.expectUnavailable !== undefined && (!groups.includes(data.expectUnavailable) || groups.length < 2)) return false;
  } else if (data.groups !== undefined || data.expectUnavailable !== undefined) return false;
  if (data.queries === undefined) return true;
  return Array.isArray(data.queries) && data.queries.length && data.queries.every(q => {
    if (typeof q?.text !== 'string' || [...q.text.trim()].length < 3 || q.text.length > profiles[profile].max) return false;
    if (q.expectHits !== undefined && typeof q.expectHits !== 'boolean') return false;
    if (q.expectNoKnownProblem !== undefined && (profile !== 'widget' || typeof q.expectNoKnownProblem !== 'boolean')) return false;
    const numbers = q.expectNumbers;
    if (numbers !== undefined) {
      if (profile !== 'widget' || !Array.isArray(numbers) || numbers.length > 3 || new Set(numbers).size !== numbers.length) return false;
      if (!numbers.every(n => Number.isSafeInteger(n) && n > 0)) return false;
      if (q.expectHits !== undefined && q.expectHits !== (numbers.length > 0)) return false;
    }
    if (profile === 'ideas' && q.text.split(/[\s\p{P}]+/u).filter(Boolean).length < 3) return false;
    return ['ru', 'uz', 'en'].includes(q.locale);
  });
}

function route(profile, hubUrl, actor, { text, locale }) {
  const headers = actor.token ? { authorization: 'Bearer ' + actor.token } : { cookie: actor.cookie };
  const get = (path, params) => [hubUrl + path + '?' + new URLSearchParams(params), { method: 'GET', headers }];
  const post = (path, payload) => [hubUrl + path, {
    method: 'POST', headers: { ...headers, origin: hubUrl, 'content-type': 'application/json' }, body: JSON.stringify(payload),
  }];
  switch (profile) {
    case 'widget': return post('/api/suggest', { text, locale, sessionId: crypto.randomUUID() });
    case 'tickets': return get('/api/embed/tickets', { q: text });
    case 'ideas': return get('/api/ideas/similar', { text, locale });
    case 'palette': return post('/api/agent/palette', { q: text, locale });
    case 'kb-portal': case 'kb-widget':
      return get('/api/kb/search', { q: text, locale, zone: profile === 'kb-widget' ? 'widget' : 'portal', mode: 'search' });
  }
}

const failed = { kind: 'error', invalid: true };
const useful = empty => ({ kind: 'useful', empty });

function palette(groups, data) {
  if (!Array.isArray(groups) || new Set(groups.map(g => g.kind)).size !== groups.length) return failed;
  const flags = {};
  let mismatch = false;
  let empty = true;
  for (const group of groups) {
    const { kind, items, partial = false, unavailable = false } = group;
    if (!kinds.includes(kind) || !Array.isArray(items) || typeof partial !== 'boolean' || typeof unavailable !== 'boolean') return failed;
    if (items.length > 5 || (items.length && unavailable) || items.some(item => typeof item?.href !== 'string' || typeof item.label !== 'string')) return failed;
    if (!data.groups.includes(kind) || unavailable !== (kind === data.expectUnavailable)) mismatch = true;
    if (items.length) empty = false;
    flags[kind] = { partial, unavailable, nonEmpty: items.length > 0 };
  }
  if (data.groups.some(kind => !flags[kind])) mismatch = true;
  return { ...useful(empty), flags, mismatch };
}

function classify(profile, body, data) {
  if (!body || typeof body !== 'object' || 'error' in body || 'code' in body) return failed;
  if (body.limited === true || body.searchLimited === true) {
    if (profile === 'widget' && (body.limited !== true || !Array.isArray(body.items) || body.items.length)) return failed;
    return { kind: 'limited', limited200: true };
  }
  if (profile === 'palette') return palette(body.groups, data);
  const items = profile.startsWith('kb-') ? body.articles : body.items;
  if (!Array.isArray(items) || items.some(item => !Number.isSafeInteger(item?.number) || typeof item.title !== 'string')) return failed;
  const ok = useful(items.length === 0);
  if (profile === 'widget') return body.limited === false && items.length <= 3 ? ok : failed;
  if (profile === 'ideas') return items.length <= 5 && items.every(item => ideaStatuses.includes(item.status)) ? ok : failed;
  if (profile === 'tickets') {
    const basic = body.searchBasic ?? false;
    if (typeof basic !== 'boolean') return failed;
    return { ...ok, basic, mismatch: data.expectBasic !== undefined && data.expectBasic !== basic };
  }
  if (!modes.includes(body.mode)) return failed;
  return { ...ok, mode: body.mode, mismatch: data.expectMode !== undefined && data.expectMode !== body.mode };
}

export function diagnostics(profile, samples, data) {
  const details = { mismatches: samples.filter(s => s.mismatch).length };
  if (profile === 'widget') {
    details.numbersChecked = samples.filter(s => s.numbersChecked).length;
  } else if (profile.startsWith('kb-')) {
    for (const mode of modes) details[mode] = samples.filter(s => s.mode === mode).length;
  } else if (profile === 'tickets') {
    details.basic = samples.filter(s => s.basic).length;
  } else if (profile === 'palette') {
    details.groups = {};
    const replies = samples.filter(s => s.flags);
    for (const kind of kinds) {
      const flags = replies.map(s => s.flags[kind]).filter(Boolean);
      if (flags.length || data.groups.includes(kind)) details.groups[kind] = {
        missing: replies.length - flags.length, nonEmpty: flags.filter(f => f.nonEmpty).length,
        unavailable: flags.filter(f => f.unavailable).length, partial: flags.filter(f => f.partial).length,
      };
    }
  }
  return details;
}

export async function request(transport, data, actor, query, { profile, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const [url, options] = route(profile, data.hubUrl, actor, query);
    const response = await transport(url, { ...options, redirect: 'error', signal: controller.signal });
    if (response.status !== 200) {
      await response.body?.cancel();
      return response.status === 429 ? { kind: 'limited' } : { kind: 'error', httpError: true };
    }
    const body = await response.json();
    const result = classify(profile, body, data);
    if (result.kind === 'useful') {
      if (query.expectHits !== undefined && result.empty === query.expectHits) result.mismatch = true;
      if (query.expectNoKnownProblem && body.knownProblem !== null) result.mismatch = true;
      const numbers = query.expectNumbers;
      if (numbers) {
        result.numbersChecked = true;
        if (numbers.length !== body.items.length || numbers.some((n, i) => body.items[i].number !== n)) result.mismatch = true;
      }
    }
    return result;
  } catch (error) {
    if (controller.signal.aborted) return { kind: 'error', timeout: true };
    return error instanceof SyntaxError ? failed : { kind: 'error', transportError: true };
  } finally {
    clearTimeout(timer);
  }
}

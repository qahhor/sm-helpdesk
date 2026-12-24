import type { StatusTone } from '@/ui/components/StatusLabel';

export const reviewKeys = [
  'from','to','find','orgId','team','channel','goal','agentId','outcome','sample','reviewStatus','size','revision','drafts',
] as const;

export function reviewParams(get: (key: string) => string | null | undefined) {
  const params = new URLSearchParams({ view: 'review' });
  for (const key of reviewKeys) {
    const value = get(key)?.trim().slice(0, 100);
    if (value) params.set(key, value);
  }
  return params;
}

export function reviewTone(state: string): StatusTone {
  switch (state) {
    case 'published': return 'green';
    case 'final': return 'teal';
    case 'disputed': return 'orange';
    case 'pending': return 'blue';
    default: return 'gray';
  }
}

export type Preview =
  | { score: number | null }
  | { error: 'needGrade' | 'needMessage' | 'needAudio' | 'needProof' | 'needClear' | 'needDecision'; field: string };

export function previewReview(data: FormData, criteria: readonly string[], chat: boolean, strict: boolean, disputed: boolean): Preview {
  const read = (key: string) => String(data.get(key) ?? '').trim();
  const critical = data.has('critical');
  const grades = criteria.map(read);
  const from = read('from');
  const to = read('to');
  const range = from !== '' && to !== '' && Number(from) >= 0 && Number(from) < Number(to);
  const audio = from || to || read('speaker') || read('language');
  const empty = !grades.some(Boolean) && !critical;
  if (empty) {
    if (disputed) return { error: 'needDecision', field: criteria[0]! };
    if (read('messageId')) return { error: 'needClear', field: 'messageId' };
    if (audio && (!range || !read('speaker'))) return { error: 'needAudio', field: 'from' };
  } else {
    const missing = criteria.find(k => !['0','1','2'].includes(read(k)));
    if (missing) return { error: 'needGrade', field: missing };
    if (chat && !read('messageId')) return { error: 'needMessage', field: 'messageId' };
    if (!chat && (!range || read('speaker') !== 'staff' || !read('language')))
      return { error: 'needAudio', field: !range ? 'from' : read('speaker') !== 'staff' ? 'speaker' : 'language' };
  }
  for (const key of criteria) {
    const required = !empty && strict && (critical || read(key) !== '2');
    const fields = ['reason','messageId','from','to'].map(k => key + '.' + k);
    const proof = fields.find(k => read(k));
    if (empty && proof) return { error: 'needClear', field: proof };
    if (required && !read(key + '.reason')) return { error: 'needProof', field: key + '.reason' };
    if (chat) {
      if (required && !read(key + '.messageId')) return { error: 'needProof', field: key + '.messageId' };
    } else {
      const a = read(key + '.from'), b = read(key + '.to');
      if ((required || a || b) && (!a || !b || Number(a) < Number(from) || Number(a) >= Number(b) || Number(b) > Number(to)))
        return { error: 'needProof', field: key + '.from' };
    }
  }
  if (empty) return { score: null };
  return { score: critical ? 0 : grades.reduce((sum, n) => sum + Number(n), 0) * 10 };
}

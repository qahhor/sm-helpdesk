import 'server-only';

// Порядок и курсор должны описывать одни и те же столбцы, в том числе после возврата из карточки.
export const CANDIDATE_SORTS = ['sources', 'orgs', 'recent'] as const;
export type CandidateSort = (typeof CANDIDATE_SORTS)[number];
export const CANDIDATE_FOCUS = ['findings', 'many', 'single'] as const;

const CURSOR = /^(?:(orgs|recent):)?(\d{1,9}),(\d{1,9}),(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z),([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;

export function candidatePosition(value?: string) {
  const match = value && value.length <= 120 ? CURSOR.exec(value) : null;
  if (!match || !Number.isFinite(Date.parse(match[4]!)) || new Date(match[4]!).toISOString() !== match[4]) return null;
  return { sort: match[1] ?? 'sources', sources: Number(match[2]), orgs: Number(match[3]), on: match[4]!, id: match[5]! };
}

export function isCandidateCursor(value?: string, sort: CandidateSort = 'sources'): value is string {
  return candidatePosition(value)?.sort === sort;
}

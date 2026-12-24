import type {AiReviewList, AiReviewRow, ReviewCounts, ReviewScope} from '@/modules/hda/api/review';

export type ReviewResult = NonNullable<AiReviewRow['reviewResult']>;
export type Selection = {
  list: AiReviewList;
  scope: ReviewScope;
  find: string;
  reason?: NonNullable<AiReviewRow['flagReason']>;
  decision?: 'answer' | 'clarify';
  before?: string;
};

export function reviewHref(current: Selection, next: Partial<Selection> = {}) {
  const {list,scope,find,reason,decision} = {...current,...next};
  const params = new URLSearchParams();
  if (list !== 'flagged') params.set('list',list);
  if (scope !== 'open') params.set('scope',scope);
  if (find) params.set('find',find);
  if (list === 'flagged' && reason) params.set('reason',reason);
  if (list === 'flagged' && decision) params.set('decision',decision);
  if (next.before) params.set('before',next.before);
  return '/agent/ai-review' + (params.size ? '?' + params : '');
}

export function reviewTotals(counts: ReviewCounts) {
  const reviewed = counts.solution_fixed + counts.threshold_raised + counts.no_change;
  const all = counts.open + reviewed;
  return {...counts, reviewed, all, percent: all ? reviewed * 100 / all : null};
}

export function moveReview(counts: ReviewCounts, previous: ReviewResult | null, result: ReviewResult) {
  if (previous === result) return counts;
  const key = previous ?? 'open';
  return {...counts, [key]:counts[key]-1, [result]:counts[result]+1};
}

import {z} from 'zod';
import {listQuery} from '@/lib/list-search';
import {firstParam} from '@/lib/search-params';
import {AI_FLAG_REASONS} from '@/modules/hda/api/constants';
import {AI_REVIEW_LISTS, REVIEW_SCOPES, reviewCursor} from '@/modules/hda/api/review';
import type {Selection} from './desk';

export type ReviewSearch = Record<string,string | string[] | undefined>;

export function readReview(query: ReviewSearch): Selection {
  const list = z.enum(AI_REVIEW_LISTS).safeParse(firstParam(query.list)).data ?? 'flagged';
  return {
    list,
    scope: z.enum(REVIEW_SCOPES).safeParse(firstParam(query.scope)).data ?? 'open',
    find: listQuery(query),
    reason: list === 'flagged' ? z.enum(AI_FLAG_REASONS).safeParse(firstParam(query.reason)).data : undefined,
    decision: list === 'flagged' ? z.enum(['answer','clarify']).safeParse(firstParam(query.decision)).data : undefined,
    before: reviewCursor.safeParse(firstParam(query.before)).data,
  };
}

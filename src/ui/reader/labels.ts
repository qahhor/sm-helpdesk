import 'server-only';
import { getTranslations } from 'next-intl/server';
import { COMMENT_BODY_MAX, FEEDBACK_COMMENT_MAX, FEEDBACK_REASONS, type FeedbackReason } from '@/modules/hdk/api/constants';
import type { CommentsLabels } from './Comments';
import type { FeedbackLabels } from './FeedbackForm';

// Тексты форм читателя из messages/*.json (пространства kbFeedback и kbComments) для страниц обеих зон. Сессию не
// читает: язык берётся из адреса страницы, поэтому годится и для открытой справки.

export async function feedbackLabels(): Promise<FeedbackLabels> {
  const t = await getTranslations('kbFeedback');
  return {
    question: t('question'),
    yes: t('yes'),
    no: t('no'),
    reasonLegend: t('reasonLegend'),
    reasons: Object.fromEntries(FEEDBACK_REASONS.map((reason) => [reason, t(`reasons.${reason}`)])) as Record<FeedbackReason, string>,
    commentLabel: t('commentLabel'),
    commentHint: t('commentHint', { max: FEEDBACK_COMMENT_MAX }),
    send: t('send'),
    back: t('back'),
    thanks: t('thanks'),
    thanksBad: t('thanksBad'),
    already: t('already'),
    failed: t('failed'),
    limited: t('limited'),
  };
}

export async function commentsLabels(): Promise<CommentsLabels> {
  const t = await getTranslations('kbComments');
  return {
    title: t('title'),
    intro: t('intro'),
    empty: t('empty'),
    label: t('label'),
    hint: t('hint', { max: COMMENT_BODY_MAX }),
    send: t('send'),
    sent: t('sent'),
    pending: t('pending'),
    rejected: t('rejected'),
    rejectedReason: t.raw('rejectedReason') as string,
    mine: t('mine'),
    anonymous: t('anonymous'),
    errors: { invalid: t('errors.invalid', { max: COMMENT_BODY_MAX }), limited: t('errors.limited'), not_found: t('errors.not_found'), failed: t('errors.failed') },
  };
}

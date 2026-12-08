import 'server-only';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { MEDIA_MAX_BYTES, MEDIA_STORED_PREFIXES, ownMediaKeys } from '../pref';
import { transferImageExtension } from '../transfer/model';

export const PRINT_PATH = '/api/internal/kb-export/print';
export const PRINT_MEDIA_PATH = '/api/internal/kb-export/media/';
export const MAX_PRINT_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_PRINT_RESULT_BYTES = 96 * 1024 * 1024;
const CAPABILITY_MS = 35_000;
const authorizationSchema = z.string().regex(/^KBPrint [0-9]{13}\.[0-9a-f]{64}\.[0-9a-f]{64}$/);
const mediaAuthorizationSchema = z.string().regex(/^KBPrintMedia [A-Za-z0-9_-]{1,1024}\.[0-9a-f]{64}$/);

const mediaSchema = z.object({
  id: z.uuid(),
  key: z.string(),
  mime: z.string().refine((type) => Boolean(transferImageExtension(type))),
  size: z.number().int().positive().max(MEDIA_MAX_BYTES),
  hash: z.string().regex(/^[0-9a-f]{64}$/).nullable(),
});
export type PrintMedia = z.infer<typeof mediaSchema>;
const mediaClaimSchema = z.object({ expires: z.number().int(), media: mediaSchema });

function sign(claim: string, key: string, scope = 'print') {
  return createHmac('sha256', Buffer.from(key, 'base64')).update(`hdk:pdf-${scope}:v1\0`).update(claim).digest();
}

function fresh(expires: number) {
  const now = Date.now();
  return expires > now && expires <= now + CAPABILITY_MS;
}

export function printDigest(body: Uint8Array) {
  return createHash('sha256').update(body).digest('hex');
}

export function makePrintAuthorization(body: Uint8Array, key: string, now = Date.now()) {
  const claim = `${now + CAPABILITY_MS}.${printDigest(body)}`;
  return `KBPrint ${claim}.${sign(claim, key).toString('hex')}`;
}

export function authorizedPrintDigest(authorization: string | null, key: string) {
  if (!authorizationSchema.safeParse(authorization).success || !authorization) return null;
  const [expiry, digest, signature] = authorization.slice('KBPrint '.length).split('.');
  if (!fresh(Number(expiry))) return null;
  const expected = sign(`${expiry}.${digest}`, key);
  return timingSafeEqual(expected, Buffer.from(signature, 'hex')) ? digest : null;
}

export function makePrintMediaAuthorization(media: PrintMedia, key: string, now = Date.now()) {
  const claim = Buffer.from(JSON.stringify({ expires: now + CAPABILITY_MS, media: mediaSchema.parse(media) })).toString('base64url');
  return `KBPrintMedia ${claim}.${sign(claim, key, 'media').toString('hex')}`;
}

export function authorizedPrintMedia(authorization: string | null, id: string, key: string) {
  if (!mediaAuthorizationSchema.safeParse(authorization).success || !authorization) return null;
  const [claim, signature] = authorization.slice('KBPrintMedia '.length).split('.');
  if (!timingSafeEqual(sign(claim, key, 'media'), Buffer.from(signature, 'hex'))) return null;
  let decoded: unknown;
  try {
    decoded = JSON.parse(Buffer.from(claim, 'base64url').toString());
  } catch {
    return null;
  }
  const parsed = mediaClaimSchema.safeParse(decoded);
  if (!parsed.success) return null;
  const { expires, media } = parsed.data;
  if (!fresh(expires) || id !== media.id || !MEDIA_STORED_PREFIXES.some((prefix) => media.key.startsWith(prefix))
      || !ownMediaKeys(media.id, media.key).includes(media.key)) return null;
  return media;
}

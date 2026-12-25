import 'server-only';
import { type SystemActor, withActor } from '@/db/with-actor';
import { type CertificateReader, createCertificateReader } from '../domain/certificate';
import { activeDomain, helpSitesTx } from '../core/help-sites';

// Модуль hdk, слой api: сроки сертификатов своих доменов баз (план HDK3, Д7; решение 0679). Файл входит в сборку команд
// сервера, поэтому api/public.ts не импортирует: за ним тянется библиотека входа (tests/integration/cli.test.ts).

/** Caddy продлевает сертификат за 30 дней до конца срока: меньше двух недель значит, что продление не удаётся. */
export const CERTIFICATE_WARN_DAYS = 14;

export type DomainCertificate = { domain: string; daysLeft: number | null; ok: boolean };

/** Сроки сертификатов работающих доменов баз. Только системный актор. */
export async function domainCertificates(actor: SystemActor, input: { at: string; now?: Date; reader?: CertificateReader }): Promise<DomainCertificate[]> {
  if (actor?.type !== 'system') throw new Error('Сроки сертификатов проверяет только система');
  const domains = (await withActor(actor, (tx) => helpSitesTx(tx, { live: true }))).map(activeDomain).filter((domain) => domain !== null);
  const reader = input.reader ?? createCertificateReader(input.at);
  const now = input.now ?? new Date();
  const result: DomainCertificate[] = [];
  // По одному: доменов единицы, а Caddy при первом обращении может выпускать сертификат.
  for (const domain of domains) {
    const daysLeft = await reader.daysLeft(domain, now);
    result.push({ domain, daysLeft, ok: daysLeft !== null && daysLeft >= CERTIFICATE_WARN_DAYS });
  }
  return result;
}

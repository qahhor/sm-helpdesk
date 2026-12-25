import 'server-only';
import { connect } from 'node:tls';

// Срок сертификата домена базы (план HDK3, Д7; решение 0679). Снаружи виден сертификат Cloudflare, поэтому срок читается
// у самого Caddy: соединение TLS внутри сети Docker с именем домена. Интерфейс, настоящая проверка и заглушка для
// тестов (CONTRIBUTING, раздел 5). Запрос HTTP не отправляется, проверяется только рукопожатие.

/** Дней до конца срока; null: Caddy не отдал сертификат на это имя. */
export interface CertificateReader {
  daysLeft(domain: string, now: Date): Promise<number | null>;
}

const TIMEOUT_MS = 10_000;
const DAY = 86_400_000;

/** @param at узел и порт Caddy внутри сети, например caddy:443 */
export function createCertificateReader(at: string): CertificateReader {
  const [host, port] = at.split(':') as [string, string];
  return {
    daysLeft: (domain, now) =>
      new Promise((resolve) => {
        const done = (value: number | null) => {
          socket.destroy();
          resolve(value);
        };
        // Доверие не проверяется намеренно: нужен срок любого сертификата, который отдаёт Caddy, данные не передаются.
        const socket = connect({ host, port: Number(port), servername: domain, rejectUnauthorized: false, timeout: TIMEOUT_MS }, () => {
          const until = Date.parse(socket.getPeerCertificate().valid_to ?? '');
          done(Number.isNaN(until) ? null : Math.floor((until - now.getTime()) / DAY));
        });
        socket.once('timeout', () => done(null));
        socket.once('error', () => done(null));
      }),
  };
}

import { timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyRequest } from 'fastify';

/**
 * In production the API sits behind the site's edge proxy (a Cloudflare Pages Function), which
 * adds a shared secret to every request. With a secret configured, requests without it are
 * refused, so nobody can skip the edge and call the API host directly. That also makes the
 * client IP header the proxy adds trustworthy: only the proxy can have set it.
 */
export const PROXY_SECRET_HEADER = 'x-proxy-secret';
export const CLIENT_IP_HEADER = 'x-client-ip';

export function registerProxyGuard(app: FastifyInstance, secret: string): void {
  app.addHook('onRequest', async (request, reply) => {
    // The host's health check calls the API directly, and it reveals nothing.
    if (request.url === '/api/health') return;
    if (!secretMatches(request.headers[PROXY_SECRET_HEADER], secret)) {
      return reply.code(403).send({ error: 'Use the website.' });
    }
  });
}

/**
 * The client's IP, for the sign-in throttle. Behind the proxy it's the header the proxy set
 * (the socket address would be Cloudflare's); otherwise it's the socket address.
 */
export function clientIp(request: FastifyRequest, behindProxy: boolean): string {
  const forwarded = request.headers[CLIENT_IP_HEADER];
  if (behindProxy && typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.slice(0, 64); // it's a map key; an IPv6 address is at most 45 characters
  }
  return request.ip;
}

/** Compares in constant time, so response timing doesn't leak the secret a byte at a time. */
function secretMatches(sent: string | string[] | undefined, secret: string): boolean {
  if (typeof sent !== 'string') return false;
  const a = Buffer.from(sent);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

import { createHmac } from 'node:crypto';

/**
 * A code that tells visitors apart without storing who they are. The address is mixed with a secret
 * and today's date, so the code can't be turned back into an address or followed from day to day.
 */
export function visitorId(address: string, secret: string, now = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  return createHmac('sha256', secret)
    .update(`${day}|${network(address)}`)
    .digest('hex')
    .slice(0, 24);
}

/** One home or phone usually has a whole block of IPv6 addresses, so count the block and not each one. */
function network(address: string): string {
  const clean = address.trim().toLowerCase();
  const ipv4 = /^(?:::ffff:)?(\d+\.\d+\.\d+\.\d+)$/.exec(clean)?.[1];
  if (ipv4) return ipv4;
  if (!clean.includes(':')) return clean;
  const [head = '', tail] = clean.split('::');
  const left = head ? head.split(':') : [];
  const right = tail ? tail.split(':') : [];
  const zeros = tail === undefined ? 0 : Math.max(0, 8 - left.length - right.length);
  const groups = [...left, ...Array<string>(zeros).fill('0'), ...right];
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':'); // prettier-ignore
}

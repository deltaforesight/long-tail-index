// A token bucket per caller: `burst` requests at once, refilled at `perSecond`.
export function rateLimit(burst, perSecond, now = Date.now) {
  const buckets = new Map();
  return caller => {
    const time = now();
    // A bucket this old has refilled, so forgetting it changes nothing.
    if (buckets.size > 10_000) for (const [key, bucket] of buckets) if (time - bucket.time > burst / perSecond * 1000) buckets.delete(key);
    const bucket = buckets.get(caller) ?? { tokens: burst, time };
    bucket.tokens = Math.min(burst, bucket.tokens + (time - bucket.time) / 1000 * perSecond);
    bucket.time = time;
    buckets.set(caller, bucket);
    if (bucket.tokens < 1) return false;
    bucket.tokens -= 1;
    return true;
  };
}

// Behind reverse proxies the socket address is the proxy. Each proxy appends the address it saw to
// X-Forwarded-For, so with `proxies` trusted proxies the caller is that many entries from the right.
// Anything further left was sent by the client and proves nothing.
export function callerAddress(req, proxies) {
  const forwarded = proxies > 0 ? String(req.headers['x-forwarded-for'] ?? '').split(',').map(part => part.trim()).filter(Boolean) : [];
  return forwarded.at(-proxies) ?? req.socket.remoteAddress;
}

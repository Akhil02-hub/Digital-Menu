// api/_ntfy.js — server-side notification publisher.
// Credentials live in Vercel environment variables (never in the frontend).
const BASE   = process.env.NTFY_URL || 'https://ntfy.sh';
const TOPIC  = process.env.NTFY_TOPIC_KITCHEN;
const WAITER = process.env.NTFY_TOPIC_WAITERS;
const TOKEN  = process.env.NTFY_TOKEN;   // optional: self-hosted / protected topics

/** HTTP header values must be ASCII-safe; ntfy bodies stay UTF-8. */
function asciiHeader(value) {
  return String(value == null ? '' : value)
    .replace(/\u00b7/g, '-')
    .replace(/[^\x20-\x7E]/g, '');
}

export async function notify({ topic = 'kitchen', title, message, priority = 'default', tags = [] }) {
  const target = topic === 'waiters' ? WAITER : TOPIC;
  if (!target) return { skipped: true, reason: 'topic not configured' };

  const headers = {
    Title: asciiHeader(title),
    Priority: priority,
    Tags: asciiHeader(tags.join(','))
  };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  try {
    const r = await fetch(`${BASE.replace(/\/$/, '')}/${encodeURIComponent(target)}`, {
      method: 'POST',
      headers,
      body: String(message == null ? '' : message),
      signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(4000) : undefined
    });
    return { ok: r.ok, status: r.status };
  } catch (err) {
    // A failed notification must never fail the order write.
    return { ok: false, error: String(err) };
  }
}

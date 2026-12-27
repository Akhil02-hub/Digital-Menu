// api/_ntfy.js — server-side notification publisher.
// Credentials live in Vercel environment variables (never in the frontend).
const BASE   = process.env.NTFY_URL || 'https://ntfy.sh';
const TOPIC  = process.env.NTFY_TOPIC_KITCHEN;
const WAITER = process.env.NTFY_TOPIC_WAITERS;
const TOKEN  = process.env.NTFY_TOKEN;   // optional: self-hosted / protected topics

export async function notify({ topic = 'kitchen', title, message, priority = 'default', tags = [] }) {
  const target = topic === 'waiters' ? WAITER : TOPIC;
  if (!target) return { skipped: true, reason: 'topic not configured' };

  const headers = {
    Title: title,                       // ntfy headers must be ASCII-safe
    Priority: priority,
    Tags: tags.join(',')
  };
  if (TOKEN) headers.Authorization = `Bearer ${TOKEN}`;

  try {
    const r = await fetch(`${BASE.replace(/\/$/, '')}/${target}`, {
      method: 'POST',
      headers,
      body: message
    });
    return { ok: r.ok, status: r.status };
  } catch (err) {
    // A failed notification must never fail the order write.
    return { ok: false, error: String(err) };
  }
}

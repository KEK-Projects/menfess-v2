export default function handler(request) {
  if (request.method !== 'GET') {
    return Response.json({ ok: false }, { status: 405 });
  }
  return Response.json(
    { ok: true, service: 'menfes-telegram-bot', time: new Date().toISOString() },
    { headers: { 'cache-control': 'no-store' } },
  );
}

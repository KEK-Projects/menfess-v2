export function GET() {
  return Response.json(
    { ok: true, service: 'menfes-telegram-bot', time: new Date().toISOString() },
    { headers: { 'cache-control': 'no-store' } },
  );
}

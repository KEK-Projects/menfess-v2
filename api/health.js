import { getConfig } from '../src/config.js';
import { safeEqual } from '../src/crypto.js';
import { RedisClient } from '../src/redis.js';
import { SupabaseClient } from '../src/supabase.js';

export async function GET(request) {
  const url = new URL(request.url);
  const deep = url.searchParams.get('deep') === '1';

  if (!deep) {
    return Response.json(
      { ok: true, service: 'menfes-telegram-bot', time: new Date().toISOString() },
      { headers: { 'cache-control': 'no-store' } },
    );
  }

  let config;
  try {
    config = getConfig();
  } catch {
    return Response.json({ ok: false, error: 'server_misconfigured' }, { status: 500 });
  }

  const authorization = request.headers.get('authorization') || '';
  if (!config.cronSecret || !safeEqual(authorization, `Bearer ${config.cronSecret}`)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const supabase = new SupabaseClient(config.supabaseUrl, config.supabaseKey);
  const redis = new RedisClient(config.redisUrl, config.redisToken);
  const checks = await Promise.allSettled([
    supabase.rpc('menfes_stats', {}),
    redis.command('PING'),
  ]);
  const ok = checks.every((check) => check.status === 'fulfilled');

  return Response.json(
    {
      ok,
      supabase: checks[0].status === 'fulfilled' ? 'ok' : 'error',
      redis: checks[1].status === 'fulfilled' ? 'ok' : 'error',
      time: new Date().toISOString(),
    },
    { status: ok ? 200 : 503, headers: { 'cache-control': 'no-store' } },
  );
}

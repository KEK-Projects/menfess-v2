import { getConfig } from '../src/config.js';
import { safeEqual } from '../src/crypto.js';
import { RedisClient } from '../src/redis.js';
import { SupabaseClient } from '../src/supabase.js';

export async function GET(request) {
  let config;
  try {
    config = getConfig();
  } catch (error) {
    console.error(JSON.stringify({ level: 'error', event: 'config_invalid', error: error.message }));
    return Response.json({ ok: false, error: 'server_misconfigured' }, { status: 500 });
  }

  if (!config.cronSecret) {
    return Response.json({ ok: false, error: 'cron_secret_not_configured' }, { status: 503 });
  }

  const authorization = request.headers.get('authorization') || '';
  if (!safeEqual(authorization, `Bearer ${config.cronSecret}`)) {
    return Response.json({ ok: false, error: 'unauthorized' }, { status: 401 });
  }

  const supabase = new SupabaseClient(config.supabaseUrl, config.supabaseKey);
  const redis = new RedisClient(config.redisUrl, config.redisToken);

  try {
    const [cleanup] = await Promise.all([
      supabase.rpc('maintenance_cleanup', {
        p_body_retention_days: config.bodyRetentionDays,
        p_report_retention_days: config.reportRetentionDays,
        p_record_retention_days: config.recordRetentionDays,
      }),
      redis.command('PING'),
    ]);
    return Response.json({ ok: true, cleanup });
  } catch (error) {
    console.error(
      JSON.stringify({ level: 'error', event: 'maintenance_failed', error: error.message }),
    );
    return Response.json({ ok: false, error: 'maintenance_failed' }, { status: 503 });
  }
}

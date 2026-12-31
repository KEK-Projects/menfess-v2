const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class RedisClient {
  constructor(url, token) {
    this.url = url;
    this.token = token;
  }

  async request(path, body, attempt = 0) {
    const commandName = path === '/pipeline' ? 'PIPELINE' : String(body?.[0] || '').toUpperCase();
    const idempotent = ['GET', 'SET', 'DEL', 'PING', 'PIPELINE'].includes(commandName);
    let response;
    try {
      response = await fetch(`${this.url}${path}`, {
        method: 'POST',
        headers: {
          authorization: `Bearer ${this.token}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(2500),
      });
    } catch (error) {
      if (idempotent && attempt < 2) {
        await sleep(120 * 2 ** attempt + Math.random() * 80);
        return this.request(path, body, attempt + 1);
      }
      throw new Error(`Upstash Redis tidak dapat dihubungi: ${error.message}`);
    }

    const data = await response.json().catch(() => null);
    if (!response.ok) {
      if (idempotent && (response.status === 429 || response.status >= 500) && attempt < 2) {
        await sleep(120 * 2 ** attempt + Math.random() * 80);
        return this.request(path, body, attempt + 1);
      }
      throw new Error(`Upstash Redis gagal (${response.status}): ${data?.error || 'respons tidak valid'}`);
    }
    return data;
  }

  async command(...args) {
    const data = await this.request('', args);
    if (data?.error) throw new Error(`Upstash Redis gagal: ${data.error}`);
    return data?.result;
  }

  async pipeline(commands) {
    if (commands.length === 0) return [];
    const data = await this.request('/pipeline', commands);
    if (!Array.isArray(data)) throw new Error('Respons pipeline Upstash Redis tidak valid');
    return data.map((item) => {
      if (item?.error) throw new Error(`Upstash Redis gagal: ${item.error}`);
      return item?.result;
    });
  }

  evalScript(script, keys, args) {
    return this.command('EVAL', script, keys.length, ...keys, ...args);
  }
}

export const draftKey = (userHash) => `menfes:draft:${userHash}`;
export const quotaKey = (userHash) => `menfes:quota:${userHash}`;
export const panelKey = (userHash) => `menfes:panel:${userHash}`;

// Satu round trip untuk mengambil draft, memeriksa kuota, memakai kuota,
// dan menghapus draft. Ini mencegah klik ganda menerbitkan menfes dua kali.
export const CONSUME_DRAFT_SCRIPT = `
local draft = redis.call('GET', KEYS[1])
if not draft then
  return {'missing'}
end

local decodedDraft = cjson.decode(draft)
if decodedDraft.id ~= ARGV[1] then
  return {'stale'}
end

local now = tonumber(ARGV[2])
local cooldownSeconds = tonumber(ARGV[3])
local dailyLimit = tonumber(ARGV[4])
local today = ARGV[5]

local quotaRaw = redis.call('GET', KEYS[2])
local quota = {}
if quotaRaw then
  quota = cjson.decode(quotaRaw)
end

if quota.banned == true then
  return {'banned'}
end

if quota.day ~= today then
  quota.day = today
  quota.count = 0
end

if quota.cooldown_until and tonumber(quota.cooldown_until) > now then
  return {'cooldown', tostring(math.ceil(tonumber(quota.cooldown_until) - now))}
end

if tonumber(quota.count or 0) >= dailyLimit then
  return {'daily_limit'}
end

quota.count = tonumber(quota.count or 0) + 1
quota.cooldown_until = now + cooldownSeconds

local ttl = math.max(cooldownSeconds, 172800)
redis.call('SET', KEYS[2], cjson.encode(quota), 'EX', ttl)
redis.call('DEL', KEYS[1])

return {'ok', draft, quotaRaw or ''}
`;

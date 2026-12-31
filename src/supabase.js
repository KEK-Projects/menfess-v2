const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class SupabaseClient {
  constructor(url, key) {
    this.url = url;
    this.key = key;
  }

  headers(extra = {}) {
    const headers = {
      apikey: this.key,
      'content-type': 'application/json',
      ...extra,
    };
    // Kunci lama berbentuk JWT dan memakai Authorization. Kunci sb_secret_
    // yang lebih baru cukup dikirim melalui header apikey.
    if (!this.key.startsWith('sb_')) headers.authorization = `Bearer ${this.key}`;
    return headers;
  }

  async request(path, options = {}, attempt = 0) {
    let response;
    try {
      response = await fetch(`${this.url}${path}`, {
        ...options,
        headers: this.headers(options.headers),
        signal: AbortSignal.timeout(4000),
      });
    } catch (error) {
      // Semua RPC bot dirancang idempotent berdasarkan public_id/status,
      // sehingga retry terbatas aman untuk gangguan jaringan sesaat.
      if (attempt < 2) {
        await sleep(150 * 2 ** attempt + Math.random() * 100);
        return this.request(path, options, attempt + 1);
      }
      throw new Error(`Supabase tidak dapat dihubungi: ${error.message}`);
    }

    const text = await response.text();
    let data = null;
    if (text) {
      try {
        data = JSON.parse(text);
      } catch {
        data = text;
      }
    }

    if (!response.ok) {
      if ((response.status === 429 || response.status >= 500) && attempt < 2) {
        await sleep(150 * 2 ** attempt + Math.random() * 100);
        return this.request(path, options, attempt + 1);
      }
      const detail = typeof data === 'object' ? data?.message || data?.hint || data?.code : data;
      throw new Error(`Supabase gagal (${response.status}): ${detail || 'respons tidak valid'}`);
    }
    return data;
  }

  rpc(name, args) {
    return this.request(`/rest/v1/rpc/${name}`, {
      method: 'POST',
      body: JSON.stringify(args),
    });
  }

  select(table, query) {
    return this.request(`/rest/v1/${table}?${query}`, { method: 'GET' });
  }
}

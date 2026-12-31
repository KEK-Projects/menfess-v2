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

  async request(path, options = {}) {
    let response;
    try {
      response = await fetch(`${this.url}${path}`, {
        ...options,
        headers: this.headers(options.headers),
        signal: AbortSignal.timeout(5000),
      });
    } catch (error) {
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

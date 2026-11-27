'use strict';
/** Minimal GitHub REST client using Node's built-in fetch (Node 18+). */
class GitHub {
  constructor(token, { apiUrl = 'https://api.github.com' } = {}) {
    if (!token) throw new Error('A GitHub token is required (set GITHUB_TOKEN or GH_TOKEN).');
    this.token = token;
    this.apiUrl = apiUrl;
    this.calls = 0;
  }

  async request(method, path, body) {
    const url = path.startsWith('http') ? path : this.apiUrl + path;
    for (let attempt = 0; ; attempt++) {
      this.calls++;
      const res = await fetch(url, {
        method,
        headers: {
          Authorization: `Bearer ${this.token}`,
          Accept: 'application/vnd.github+json',
          'X-GitHub-Api-Version': '2022-11-28',
          'User-Agent': 'cpe-capstone-progress',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
      // Retry transient errors and secondary rate limits a couple of times.
      if ((res.status >= 500 || res.status === 429) && attempt < 2) {
        await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
        continue;
      }
      const text = res.status === 204 ? '' : await res.text();
      let data = null;
      try { data = text ? JSON.parse(text) : null; } catch { data = text; }
      return { status: res.status, data, headers: res.headers };
    }
  }

  async paginate(path) {
    let url = path + (path.includes('?') ? '&' : '?') + 'per_page=100';
    const all = [];
    while (url) {
      const res = await this.request('GET', url);
      if (res.status !== 200) throw new Error(`GET ${url} -> ${res.status} ${JSON.stringify(res.data)}`);
      all.push(...res.data);
      const link = res.headers.get('link');
      const m = link && link.match(/<([^>]+)>;\s*rel="next"/);
      url = m ? m[1] : null;
    }
    return all;
  }
}

module.exports = { GitHub };

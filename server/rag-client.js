export class RagError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export function createRagClient(url) {
  if (!url) return null;
  const base = new URL(url);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('VENDRIX_RAG_URL deve apontar para o serviço da biblioteca.');
  }
  const root = base.href.replace(/\/$/, '');

  async function request(path, { timeout = 15_000, signal, ...options } = {}) {
    const deadline = AbortSignal.timeout(timeout);
    let response;
    try {
      response = await fetch(`${root}${path}`, { ...options, redirect: 'error', signal: signal ? AbortSignal.any([deadline, signal]) : deadline });
    } catch (error) {
      if (signal?.aborted) throw error;
      throw new RagError(503, 'A biblioteca central está indisponível.');
    }
    if (response.ok) return response;
    const body = await response.json().catch(() => ({}));
    const expected = response.status >= 400 && response.status < 500;
    throw new RagError(expected ? response.status : 503, expected && typeof body.detail === 'string'
      ? body.detail : 'A biblioteca central não conseguiu concluir a operação.');
  }

  return {
    async list() { return (await request('/documents')).json(); },
    async upload({ filename, opportunityId, documentId, body }) {
      const query = new URLSearchParams({ filename });
      if (opportunityId) query.set('opportunity_id', opportunityId);
      if (documentId) query.set('document_id', documentId);
      return (await request(`/documents?${query}`, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body })).json();
    },
    async retry(id) { return (await request(`/versions/${id}/retry`, { method: 'POST' })).json(); },
    async source(id) { return (await request(`/sources/${id}`)).json(); },
    file(id) { return request(`/versions/${id}/file`); },
    async search({ query, opportunityId, limit = 5, signal, timeout }) {
      const response = await request('/search', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query, opportunity_id: opportunityId, limit }), signal, timeout,
      });
      const result = await response.json();
      return result.sources;
    },
  };
}

CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS library_documents (
    id uuid PRIMARY KEY,
    scope_key text NOT NULL,
    display_name text NOT NULL,
    name_key text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE (scope_key, name_key)
);

CREATE TABLE IF NOT EXISTS library_versions (
    id uuid PRIMARY KEY,
    document_id uuid NOT NULL REFERENCES library_documents(id),
    version integer NOT NULL,
    filename text NOT NULL,
    format text NOT NULL CHECK (format IN ('pdf', 'pptx', 'docx', 'xlsx')),
    fingerprint text NOT NULL,
    original bytea NOT NULL,
    status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'ready', 'failed')),
    failure text,
    chunk_count integer NOT NULL DEFAULT 0,
    lease_token uuid,
    lease_until timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    indexed_at timestamptz,
    UNIQUE (document_id, version)
);

CREATE TABLE IF NOT EXISTS library_chunks (
    id uuid PRIMARY KEY,
    version_id uuid NOT NULL REFERENCES library_versions(id),
    position integer NOT NULL,
    body text NOT NULL,
    locator text NOT NULL,
    pages integer[] NOT NULL,
    embedding vector(1024) NOT NULL,
    UNIQUE (version_id, position)
);

CREATE INDEX IF NOT EXISTS library_versions_ready ON library_versions (document_id, version DESC) WHERE status = 'ready';
CREATE INDEX IF NOT EXISTS library_versions_jobs ON library_versions (created_at) WHERE status IN ('queued', 'processing');
CREATE INDEX IF NOT EXISTS library_chunks_embedding ON library_chunks USING hnsw (embedding vector_cosine_ops);

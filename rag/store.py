import os
from hashlib import sha256
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg.conninfo import make_conninfo
from psycopg.rows import dict_row


class MissingDocument(Exception):
    pass


class InvalidTransition(Exception):
    pass


class Library:
    def __init__(self):
        self.dsn = os.environ.get("RAG_DATABASE_URL") or make_conninfo(
            host=os.environ.get("RAG_DATABASE_HOST", "localhost"),
            dbname=os.environ.get("RAG_DATABASE_NAME", "vendrix"),
            user=os.environ.get("RAG_DATABASE_USER", "vendrix"),
            password=os.environ.get("RAG_DATABASE_PASSWORD", "vendrix-local"),
            connect_timeout=5,
        )

    def connect(self):
        return psycopg.connect(self.dsn, row_factory=dict_row)

    def initialize(self):
        with self.connect() as db:
            db.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))

    def list(self):
        with self.connect() as db:
            return db.execute("""
                SELECT d.id, d.display_name AS name, NULLIF(d.scope_key, '') AS opportunity_id,
                       latest.id AS version_id, latest.version, latest.status, latest.failure,
                       latest.chunk_count, latest.created_at, active.version AS active_version, active.id AS active_version_id
                FROM library_documents d
                JOIN LATERAL (
                    SELECT id, version, status, failure, chunk_count, created_at FROM library_versions
                    WHERE document_id = d.id ORDER BY version DESC LIMIT 1
                ) latest ON true
                LEFT JOIN LATERAL (
                    SELECT id, version FROM library_versions
                    WHERE document_id = d.id AND status = 'ready' ORDER BY version DESC LIMIT 1
                ) active ON true
                ORDER BY latest.created_at DESC
            """).fetchall()

    def upload(self, filename, format_name, scope, document_id, payload):
        fingerprint = sha256(payload).hexdigest()
        with self.connect() as db:
            if document_id:
                document = db.execute("""
                    SELECT id FROM library_documents WHERE id = %s AND scope_key = %s FOR UPDATE
                """, (document_id, scope)).fetchone()
                if not document:
                    raise MissingDocument()
            else:
                document = db.execute("""
                    INSERT INTO library_documents (id, scope_key, display_name, name_key)
                    VALUES (%s, %s, %s, %s)
                    ON CONFLICT (scope_key, name_key) DO UPDATE SET display_name = library_documents.display_name
                    RETURNING id
                """, (uuid4(), scope, filename, filename.casefold())).fetchone()
            latest = db.execute("""
                SELECT id, version, status, fingerprint FROM library_versions
                WHERE document_id = %s ORDER BY version DESC LIMIT 1
            """, (document["id"],)).fetchone()
            if latest and latest["fingerprint"] == fingerprint and latest["status"] != "failed":
                return {"document_id": document["id"], "version_id": latest["id"], "version": latest["version"], "status": latest["status"]}
            row = db.execute("""
                INSERT INTO library_versions (id, document_id, version, filename, format, fingerprint, original)
                VALUES (%s, %s, %s, %s, %s, %s, %s)
                RETURNING document_id, id AS version_id, version, status
            """, (uuid4(), document["id"], latest["version"] + 1 if latest else 1, filename, format_name, fingerprint, payload)).fetchone()
            return row

    def retry(self, version_id):
        with self.connect() as db:
            row = db.execute("""
                UPDATE library_versions SET status = 'queued', failure = NULL
                WHERE id = %s AND status = 'failed'
                RETURNING id AS version_id, version, status
            """, (version_id,)).fetchone()
            if not row:
                raise InvalidTransition()
            return row

    def claim(self):
        with self.connect() as db:
            return db.execute("""
                UPDATE library_versions
                SET status = 'processing', lease_token = %s, lease_until = now() + interval '30 minutes'
                WHERE id = (
                    SELECT id FROM library_versions
                    WHERE status = 'queued' OR (status = 'processing' AND lease_until < now())
                    ORDER BY created_at LIMIT 1 FOR UPDATE SKIP LOCKED
                )
                RETURNING id, lease_token, format, filename, original
            """, (uuid4(),)).fetchone()

    def finish(self, job, chunks):
        with self.connect() as db:
            row = db.execute("""
                SELECT id FROM library_versions WHERE id = %s AND lease_token = %s FOR UPDATE
            """, (job["id"], job["lease_token"])).fetchone()
            if not row:
                return
            with db.cursor() as cursor:
                cursor.executemany("""
                    INSERT INTO library_chunks (id, version_id, position, body, locator, pages, embedding)
                    VALUES (%s, %s, %s, %s, %s, %s, %s::vector)
                """, [(uuid4(), job["id"], position, *chunk) for position, chunk in enumerate(chunks)])
            db.execute("""
                UPDATE library_versions SET status = 'ready', indexed_at = now(), chunk_count = %s,
                    lease_token = NULL, lease_until = NULL WHERE id = %s
            """, (len(chunks), job["id"]))

    def fail(self, job, message):
        with self.connect() as db:
            db.execute("""
                UPDATE library_versions SET status = 'failed', failure = %s, lease_token = NULL, lease_until = NULL
                WHERE id = %s AND lease_token = %s
            """, (message, job["id"], job["lease_token"]))

    def has_ready(self, scope):
        with self.connect() as db:
            return bool(db.execute("""
                SELECT 1 FROM library_versions v JOIN library_documents d ON d.id = v.document_id
                WHERE v.status = 'ready' AND d.scope_key IN ('', %s) LIMIT 1
            """, (scope,)).fetchone())

    def search(self, embedding, scope, limit):
        with self.connect() as db:
            return db.execute("""
                WITH active AS MATERIALIZED (
                    SELECT DISTINCT ON (d.id) v.id, v.version, v.format, d.id AS document_id,
                        d.display_name AS name, NULLIF(d.scope_key, '') AS opportunity_id
                    FROM library_documents d JOIN library_versions v ON v.document_id = d.id
                    WHERE d.scope_key IN ('', %s) AND v.status = 'ready'
                    ORDER BY d.id, v.version DESC
                )
                SELECT c.id, c.body AS text, c.locator, c.pages, v.id AS version_id, v.name,
                    v.version, v.document_id, v.format, v.opportunity_id, 1 - (c.embedding <=> %s::vector) AS score
                FROM active v JOIN library_chunks c ON c.version_id = v.id
                ORDER BY score DESC, c.id LIMIT %s
            """, (scope, embedding, limit)).fetchall()

    def source(self, chunk_id):
        with self.connect() as db:
            return db.execute("""
                SELECT c.id, c.body AS text, c.locator, c.pages, v.id AS version_id, d.display_name AS name,
                    v.version, v.format, d.id AS document_id, NULLIF(d.scope_key, '') AS opportunity_id,
                    v.version = (SELECT max(version) FROM library_versions WHERE document_id = d.id AND status = 'ready') AS active
                FROM library_chunks c JOIN library_versions v ON v.id = c.version_id
                JOIN library_documents d ON d.id = v.document_id WHERE c.id = %s AND v.status = 'ready'
            """, (chunk_id,)).fetchone()

    def original(self, version_id):
        with self.connect() as db:
            return db.execute("""
                SELECT filename, format, original FROM library_versions WHERE id = %s
            """, (version_id,)).fetchone()

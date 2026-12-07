from contextlib import asynccontextmanager
from pathlib import Path
from threading import Event, Thread
from urllib.parse import quote
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request, Response
from pydantic import BaseModel, Field
from starlette.concurrency import run_in_threadpool
from starlette.middleware.trustedhost import TrustedHostMiddleware

from ingest import FORMATS, MAX_DOCUMENT, ExtractionError, embed, run_worker, validate_file
from store import InvalidTransition, Library, MissingDocument


CONTENT_TYPES = {
    "pdf": "application/pdf",
    "pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
}
library = Library()


@asynccontextmanager
async def lifespan(_app):
    await run_in_threadpool(library.initialize)
    stopped = Event()
    worker = Thread(target=run_worker, args=(library, stopped), daemon=True)
    worker.start()
    try:
        yield
    finally:
        stopped.set()
        worker.join(timeout=2)


app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)
app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost", "library"])


@app.middleware("http")
async def server_requests(request: Request, call_next):
    if "origin" in request.headers:
        return Response(status_code=403)
    return await call_next(request)


class Search(BaseModel):
    query: str = Field(min_length=1, max_length=1000)
    opportunity_id: UUID | None = None
    limit: int = Field(default=5, ge=1, le=12)


@app.get("/healthz")
def health():
    with library.connect() as db:
        db.execute("SELECT 1")
    return {"status": "ok"}


@app.get("/documents")
def documents():
    return {"documents": library.list()}


@app.post("/documents", status_code=202)
async def upload(request: Request, filename: str, opportunity_id: UUID | None = None, document_id: UUID | None = None):
    format_name = Path(filename).suffix.lower().lstrip(".")
    if format_name not in FORMATS or len(filename) > 180 or any(char in filename for char in "/\\") or any(ord(char) < 32 for char in filename):
        raise HTTPException(400, "Selecione um PDF, PPTX, DOCX ou XLSX.")
    payload = bytearray()
    async for chunk in request.stream():
        if len(payload) + len(chunk) > MAX_DOCUMENT:
            raise HTTPException(413, "O documento excede 32 MiB.")
        payload.extend(chunk)
    try:
        validate_file(format_name, payload)
        return await run_in_threadpool(library.upload, filename, format_name, str(opportunity_id or ""), document_id, bytes(payload))
    except ExtractionError as error:
        raise HTTPException(400, str(error)) from error
    except MissingDocument as error:
        raise HTTPException(404, "Material não encontrado nesse escopo.") from error


@app.post("/versions/{version_id}/retry", status_code=202)
def retry(version_id: UUID):
    try:
        return library.retry(version_id)
    except InvalidTransition as error:
        raise HTTPException(409, "A versão precisa estar com falha para entrar novamente na fila.") from error


@app.get("/sources/{chunk_id}")
def source(chunk_id: UUID):
    row = library.source(chunk_id)
    if not row:
        raise HTTPException(404, "Trecho não encontrado.")
    return row


@app.get("/versions/{version_id}/file")
def file(version_id: UUID):
    original = library.original(version_id)
    if not original:
        raise HTTPException(404, "Versão do material não encontrada.")
    disposition = "inline" if original["format"] == "pdf" else "attachment"
    return Response(content=original["original"], media_type=CONTENT_TYPES[original["format"]], headers={
        "Content-Disposition": f"{disposition}; filename*=UTF-8''{quote(original['filename'], safe='')}",
        "X-Content-Type-Options": "nosniff",
    })


@app.post("/search")
def search(request: Search):
    query = request.query.strip()
    if not query:
        raise HTTPException(400, "Informe o que deseja consultar.")
    scope = str(request.opportunity_id or "")
    if not library.has_ready(scope):
        return {"sources": []}
    return {"sources": library.search(embed([query])[0], scope, request.limit)}

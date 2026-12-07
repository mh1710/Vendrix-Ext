import logging
from functools import lru_cache
from io import BytesIO
from threading import Lock
from zipfile import BadZipFile, ZipFile

from docling.chunking import HybridChunker
from docling.datamodel.base_models import ConversionStatus, DocumentStream, InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions, TesseractCliOcrOptions
from docling.document_converter import DocumentConverter, PdfFormatOption
from docling_core.transforms.chunker.tokenizer.huggingface import HuggingFaceTokenizer
from sentence_transformers import SentenceTransformer


MODEL = "BAAI/bge-m3"
MAX_DOCUMENT = 32 * 1024 * 1024
FORMATS = {"pdf": InputFormat.PDF, "pptx": InputFormat.PPTX, "docx": InputFormat.DOCX, "xlsx": InputFormat.XLSX}
OFFICE_PARTS = {"pptx": "ppt/presentation.xml", "docx": "word/document.xml", "xlsx": "xl/workbook.xml"}
_model_lock = Lock()
_log = logging.getLogger(__name__)


class ExtractionError(Exception):
    pass


def validate_file(format_name, payload):
    if format_name == "pdf":
        if b"%PDF-" not in payload[:1024]:
            raise ExtractionError("O conteúdo do arquivo não corresponde a um PDF.")
        return
    try:
        with ZipFile(BytesIO(payload)) as office:
            if OFFICE_PARTS[format_name] not in office.namelist():
                raise ExtractionError("O conteúdo do arquivo não corresponde ao formato selecionado.")
    except BadZipFile as error:
        raise ExtractionError("Arquivo do Office inválido ou corrompido.") from error


@lru_cache(maxsize=1)
def model():
    return SentenceTransformer(MODEL, device="cpu", trust_remote_code=False)


def embed(texts):
    with _model_lock:
        vectors = model().encode(texts, normalize_embeddings=True, show_progress_bar=False)
    return ["[" + ",".join(str(float(value)) for value in vector) + "]" for vector in vectors]


@lru_cache(maxsize=1)
def converter():
    pdf = PdfPipelineOptions(do_ocr=True, do_table_structure=True, enable_remote_services=False,
                             ocr_options=TesseractCliOcrOptions(lang=["por", "eng"]))
    return DocumentConverter(allowed_formats=list(FORMATS.values()),
                             format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=pdf)})


@lru_cache(maxsize=2)
def chunker(merge_peers):
    with _model_lock:
        tokenizer = HuggingFaceTokenizer(tokenizer=model().tokenizer, max_tokens=420)
    return HybridChunker(tokenizer=tokenizer, merge_peers=merge_peers)


def location(chunk, format_name, sheet_names):
    pages = sorted({prov.page_no for item in chunk.meta.doc_items for prov in item.prov if prov.page_no > 0})
    headings = [str(heading) for heading in (chunk.meta.headings or [])]
    context = headings[-1] if headings else "Trecho do documento"
    indices = ", ".join(map(str, pages))
    if pages and format_name == "pdf":
        return f"Página {indices}", pages
    if pages and format_name == "pptx":
        return f"Slide {indices}", pages
    if pages and format_name == "xlsx":
        names = ", ".join(sheet_names.get(page, str(page)) for page in pages)
        return f"Aba {names}", pages
    return context[:250], pages


def index_document(job):
    source = DocumentStream(name=job["filename"], stream=BytesIO(job["original"]))
    result = converter().convert(source, max_file_size=MAX_DOCUMENT)
    if result.status != ConversionStatus.SUCCESS:
        raise ExtractionError("A extração do documento ficou incompleta. Confira o arquivo e tente novamente.")
    document = result.document
    # Keep spreadsheet citations specific to the sheet that contains the evidence.
    extractor = chunker(merge_peers=job["format"] != "xlsx")
    sheet_names = dict(enumerate((group.name for group in document.groups if group.label == "sheet"), start=1))
    chunks = []
    pending = []
    for part in extractor.chunk(dl_doc=document):
        text = part.text.strip()
        if not text:
            continue
        locator, pages = location(part, job["format"], sheet_names)
        pending.append((text, locator, pages, extractor.contextualize(part)))
        if len(pending) >= 12:
            chunks.extend(encode_chunks(pending))
            pending.clear()
    chunks.extend(encode_chunks(pending))
    if not chunks:
        raise ExtractionError("O documento não contém conteúdo legível para indexar.")
    return chunks


def encode_chunks(chunks):
    if not chunks:
        return []
    vectors = embed([context for _, _, _, context in chunks])
    return [(text, locator, pages, vector) for (text, locator, pages, _), vector in zip(chunks, vectors, strict=True)]


def run_worker(library, stopped):
    while not stopped.is_set():
        try:
            job = library.claim()
            if not job:
                stopped.wait(1)
                continue
            try:
                chunks = index_document(job)
            except Exception as error:
                _log.error("Extraction job failed: %s", type(error).__name__)
                failure = str(error) if isinstance(error, ExtractionError) else "A extração ou a indexação falhou. Confira o formato e a configuração do serviço."
                library.fail(job, failure)
            else:
                library.finish(job, chunks)
        except Exception as error:
            _log.error("Could not process the library queue: %s", type(error).__name__)
            stopped.wait(3)

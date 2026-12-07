import unittest
from io import BytesIO
from types import SimpleNamespace
from unittest.mock import patch

from openpyxl import Workbook
from tokenizers import Tokenizer
from tokenizers.models import WordLevel
from tokenizers.pre_tokenizers import Whitespace
from transformers import PreTrainedTokenizerFast

from ingest import chunker, index_document


class SpreadsheetIndexTest(unittest.TestCase):
    def test_keeps_short_tables_from_different_sheets_separate(self):
        book = Workbook()
        services = book.active
        services.title = "Serviços"
        services.append(["Item", "Entrega"])
        services.append(["Implantação", "Treinamento"])
        pricing = book.create_sheet("Preços")
        pricing.append(["Plano", "Mensalidade"])
        pricing.append(["Pro", "R$ 200"])
        original = BytesIO()
        book.save(original)

        raw = Tokenizer(WordLevel({"[UNK]": 0}, unk_token="[UNK]"))
        raw.pre_tokenizer = Whitespace()
        tokenizer = PreTrainedTokenizerFast(tokenizer_object=raw, unk_token="[UNK]")
        chunker.cache_clear()
        self.addCleanup(chunker.cache_clear)
        with (
            patch("ingest.model", return_value=SimpleNamespace(tokenizer=tokenizer)),
            patch("ingest.embed", side_effect=lambda texts: ["[]"] * len(texts)),
        ):
            chunks = index_document({"filename": "Catálogo.xlsx", "format": "xlsx", "original": original.getvalue()})

        self.assertEqual({location for _, location, _, _ in chunks}, {"Aba Serviços", "Aba Preços"})
        self.assertTrue(any("R$ 200" in body and pages == [2] for body, _, pages, _ in chunks))

"""Bounded in-memory uploads; OCR and PDF parsing never persist source files."""

import base64
import io
import re
import threading
import time
from uuid import uuid4

from sdk.exception.types import AppError


class DocumentImport:
    def __init__(self):
        self.uploads = {}
        self.lock = threading.RLock()
        self.ocr = None

    def execute(self, values):
        action = values.get("action")
        with self.lock:
            now = time.monotonic()
            self.uploads = {key: row for key, row in self.uploads.items() if now - row["updated"] < 600}
            if action == "begin":
                size = values.get("size")
                if type(size) is not int or not 0 < size <= 64 * 1024 * 1024 or len(self.uploads) >= 2:
                    raise AppError("cet.document_limit", http_status=400)
                token = uuid4().hex
                self.uploads[token] = {"bytes": bytearray(), "size": size, "updated": now}
                return {"upload_id": token}
            token = values.get("upload_id")
            upload = self.uploads.get(token)
            if upload is None:
                raise AppError("cet.document_expired", http_status=409)
            if action == "cancel":
                self.uploads.pop(token)
                return {}
            if action == "chunk":
                try:
                    part = base64.b64decode(values.get("data", ""), validate=True)
                except (ValueError, TypeError) as exc:
                    raise AppError("cet.invalid_command", http_status=400) from exc
                if len(part) > 256 * 1024 or values.get("offset") != len(upload["bytes"]) or len(upload["bytes"]) + len(part) > upload["size"]:
                    raise AppError("cet.invalid_command", http_status=400)
                upload["bytes"].extend(part)
                upload["updated"] = now
                return {"received": len(upload["bytes"])}
            if action != "extract" or len(upload["bytes"]) != upload["size"]:
                raise AppError("cet.invalid_command", http_status=400)
            data = bytes(upload["bytes"])
            self.uploads.pop(token)
        try:
            return self.extract(data, values)
        except AppError:
            raise
        except Exception as exc:
            raise AppError("cet.document_failed", http_status=400) from exc

    def extract(self, data, values):
        try:
            import fitz
        except ImportError as exc:
            raise AppError("cet.document_dependency", http_status=409) from exc
        start, end = values.get("page_start", 1), values.get("page_end", 10)
        if type(start) is not int or type(end) is not int or not 1 <= start <= end <= start + 39:
            raise AppError("cet.invalid_command", http_status=400)
        if data.startswith(b"%PDF"):
            with fitz.open(stream=data, filetype="pdf") as document:
                if document.needs_pass or start > len(document):
                    raise AppError("cet.document_failed", http_status=400)
                texts = []
                ocr_pages = []
                for index in range(start - 1, min(end, len(document))):
                    page = document[index]
                    text = page.get_text(sort=True)
                    if len(text.strip()) < 80:
                        if page.rect.width * page.rect.height * 1.8 ** 2 > 24000000:
                            raise AppError("cet.document_limit", http_status=400)
                        pixmap = page.get_pixmap(matrix=fitz.Matrix(1.8, 1.8), alpha=False)
                        text = self.recognize(pixmap.tobytes("png"))
                        ocr_pages.append(index + 1)
                    texts.append(text)
                    if values.get("listening_only") is True:
                        extracted = "\n".join(texts)
                        if re.search(r"Part\s*(?:II|2)\b.*?Listening", extracted, re.I | re.S) and re.search(r"Part\s*(?:III|3)\b.*?Reading", text, re.I | re.S):
                            break
                text = "\n\n".join(texts)
                if len(text) > 250000:
                    raise AppError("cet.document_limit", http_status=400)
                return {"text": text, "pages": len(texts), "total_pages": len(document), "ocr_pages": ocr_pages}
        return {"text": self.recognize(data), "pages": 1, "total_pages": 1, "ocr_pages": [1]}

    def recognize(self, data):
        try:
            from PIL import Image
            import numpy as np
            from rapidocr_onnxruntime import RapidOCR
        except ImportError as exc:
            raise AppError("cet.document_dependency", http_status=409) from exc
        with Image.open(io.BytesIO(data)) as picture:
            if picture.width * picture.height > 24000000:
                raise AppError("cet.document_limit", http_status=400)
            pixels = np.asarray(picture.convert("RGB"))[:, :, ::-1]
        with self.lock:
            if self.ocr is None:
                self.ocr = RapidOCR()
            rows, _ = self.ocr(pixels)
        return "\n".join(str(row[1]) for row in rows or [])

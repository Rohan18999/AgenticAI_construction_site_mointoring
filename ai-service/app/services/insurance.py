"""Deterministic insurance-policy extraction from PDF documents.

The service uses PyMuPDF for the embedded text layer and Tesseract OCR for
scanned pages. It never guesses a value: a field is returned only when a
pattern supports it, and an empty field is reported in ``missingFields``.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date
from typing import Any

import pymupdf
from PIL import Image

from app.config import settings

try:  # pragma: no cover - exercised when Tesseract is installed
    import pytesseract
except ImportError:  # pragma: no cover
    pytesseract = None


class InsuranceError(Exception):
    """A validation/processing failure that maps to an HTTP response."""

    def __init__(self, status_code: int, message: str) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.message = message


@dataclass
class PageText:
    number: int
    text: str
    method: str
    start: int
    end: int


MONTHS = {
    "jan": 1,
    "january": 1,
    "feb": 2,
    "february": 2,
    "mar": 3,
    "march": 3,
    "apr": 4,
    "april": 4,
    "may": 5,
    "jun": 6,
    "june": 6,
    "jul": 7,
    "july": 7,
    "aug": 8,
    "august": 8,
    "sep": 9,
    "sept": 9,
    "september": 9,
    "oct": 10,
    "october": 10,
    "nov": 11,
    "november": 11,
    "dec": 12,
    "december": 12,
}

DATE_TOKEN = (
    r"(\d{4}-\d{1,2}-\d{1,2}"
    r"|\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}"
    r"|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{2,4}"
    r"|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{2,4})"
)

POLICY_NO_RE = re.compile(
    r"(?i)\bpolicy\s*(?:no\.?|number|#)\s*[:\-]?\s*([A-Z0-9][A-Z0-9\-\/\.]{3,})"
)
POLICY_NAME_RE = re.compile(
    r"(?im)^[ \t]*(?:policy\s+name|name\s+of\s+(?:the\s+)?policy|product\s+name)"
    r"\s*[:\-]\s*([^\n]{2,160})"
)
INSURER_LABEL_RE = re.compile(
    r"(?im)^[ \t]*(?:insurance\s+(?:company|provider)|insurer|underwriter|issued\s+by)"
    r"\s*[:\-]\s*([^\n]{2,160})"
)
INSURER_NAME_RE = re.compile(
    r"\b([A-Z][A-Za-z&.,'()\-]*(?:\s+[A-Z][A-Za-z&.,'()\-]*){0,5}"
    r"\s+(?:Insurance|Assurance|Indemnity)\s*(?:Co\.?|Company|Ltd\.?|Limited|PLC|Inc\.?)?)"
)
COVERAGE_RE = re.compile(
    r"(?im)^[ \t]*(?:sum\s+insured|coverage\s+(?:amount|limit)|limit\s+of"
    r"\s+(?:indemnity|liability)|insured\s+amount|total\s+sum\s+insured)"
    r"\s*[:\-]?\s*([^\n]{1,120})"
)
VALID_FROM_RE = re.compile(
    r"(?i)(?:valid\s*from|period\s+of\s+insurance(?:\s+from)?|commencement\s+date"
    r"|start\s+date|inception\s+date|from)\s*[:\-]?\s*" + DATE_TOKEN
)
VALID_TO_RE = re.compile(
    r"(?i)(?:valid\s*to|valid\s+(?:until|upto|up\s+to)|expiry|expires|expiration"
    r"|end\s+date|to)\s*[:\-]?\s*" + DATE_TOKEN
)
PERIOD_RE = re.compile(
    r"(?is)\bfrom\s*[:\-]?\s*" + DATE_TOKEN + r"\s*(?:to|until|till|through)\s*" + DATE_TOKEN
)
INSURED_RE = re.compile(
    r"(?im)^[ \t]*(?:name\s+of\s+(?:the\s+)?insured|insured(?:\s+party)?"
    r"|policy\s+holder|proposer)\s*[:\-]\s*([^\n]{2,200})"
)
PROJECT_RE = re.compile(
    r"(?im)^[ \t]*(?:project(?:\s+name)?|site(?:\s+name)?"
    r"|location\s+of\s+(?:the\s+)?(?:project|site)|contract)\s*[:\-]\s*([^\n]{2,240})"
)
CONDITIONS_RE = re.compile(
    r"(?im)^[ \t]*(?:\d+[\.\)]\s*)?(?:coverage|scope\s+of\s+cover"
    r"|insuring\s+(?:agreement|clause)|conditions|coverage\s+conditions)\s*[:\-]?\s*$"
)
EXCLUSIONS_RE = re.compile(
    r"(?im)^[ \t]*(?:\d+[\.\)]\s*)?(?:exclusions?|what\s+is\s+not\s+covered"
    r"|excluded\s+risks?)\s*[:\-]?\s*$"
)
OTHER_RE = re.compile(
    r"(?im)^[ \t]*(?:\d+[\.\)]\s*)?(?:special\s+conditions|other\s+information"
    r"|important\s+notes|additional\s+conditions)\s*[:\-]?\s*$"
)
SECTION_RE = re.compile(
    r"(?im)^[ \t]*(?:\d+[\.\)]\s*)?(?:coverage|scope\s+of\s+cover"
    r"|insuring\s+(?:agreement|clause)|conditions|coverage\s+conditions"
    r"|exclusions?|what\s+is\s+not\s+covered|excluded\s+risks?"
    r"|special\s+conditions|other\s+information|important\s+notes"
    r"|additional\s+conditions)\s*[:\-]?\s*$"
)

TYPE_PATTERNS = [
    (re.compile(r"(?i)contractor'?s?\s+all\s*risk|\bCAR\b"), "Contractor's All Risk"),
    (re.compile(r"(?i)third[\s-]*party\s+liability|\bTPL\b"), "Third-Party Liability"),
    (re.compile(r"(?i)workm[ae]n'?s?\s+compensation|workers'?\s+compensation|\bWC\b"), "Workmen Compensation"),
    (re.compile(r"(?i)equipment\s+insurance|plant\s+and\s+machinery|machinery\s+breakdown"), "Equipment Insurance"),
    (re.compile(r"(?i)public\s+liability"), "Public Liability"),
    (re.compile(r"(?i)marine\s+(?:cargo|insurance)"), "Marine Insurance"),
    (re.compile(r"(?i)fire\s+insurance"), "Fire Insurance"),
]

TYPE_HEADING_RES = [pattern for pattern, _label in TYPE_PATTERNS] + [
    re.compile(r"(?im)^[ \t]*(?:policy\s+schedule|certificate\s+of\s+insurance)\s*$")
]

# Uppercase document headings such as "CONTRACTOR'S ALL RISK INSURANCE POLICY"
# or "POLICY SCHEDULE". They mark where a new policy begins in a combined PDF.
POLICY_HEADING_RE = re.compile(
    r"(?m)^[ \t]*(?=[^\n]{4,120}$)(?=[^\n]*\b(?:INSURANCE|POLICY)\b)"
    r"[A-Z0-9][A-Z0-9 &'(),./\-]*$"
)

CURRENCY_PATTERNS = [
    (re.compile(r"₹|\bINR\b|\bRs\.?\b", re.I), "INR"),
    (re.compile(r"\bUSD\b|\$", re.I), "USD"),
    (re.compile(r"\bEUR\b|€", re.I), "EUR"),
    (re.compile(r"\bGBP\b|£", re.I), "GBP"),
    (re.compile(r"\bAED\b|\bDhs?\b", re.I), "AED"),
    (re.compile(r"\bSAR\b", re.I), "SAR"),
]

FIELD_LABELS = {
    "insurer": "Insurance provider",
    "policyName": "Policy name",
    "policyNumber": "Policy number",
    "policyType": "Policy type",
    "coverageLimit": "Coverage amount",
    "currency": "Currency",
    "validFrom": "Policy start date",
    "validTo": "Policy expiry date",
    "insuredParty": "Insured party",
    "projectDetails": "Project or site details",
    "coverageConditions": "Coverage conditions",
    "exclusions": "Exclusions and limitations",
    "otherInfo": "Other policy information",
}


def _clean(value: str | None, max_length: int = 2000) -> str:
    text = re.sub(r"[ \t]+", " ", str(value or ""))
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text[:max_length]


def _single_line(value: str | None, max_length: int = 240) -> str:
    return _clean(re.sub(r"\s*\n\s*", " ", value or ""), max_length)


def _parse_date(raw: str | None) -> str | None:
    value = _single_line(raw, 80).strip(".,;:()[]")
    if not value:
        return None
    value = re.sub(r"(\d)(st|nd|rd|th)\b", r"\1", value, flags=re.I)

    match = re.search(r"\b(\d{4})-(\d{1,2})-(\d{1,2})\b", value)
    if match:
        year, month, day = (int(part) for part in match.groups())
        return _iso_date(year, month, day)

    match = re.search(r"\b(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})\b", value)
    if match:
        first, second, year = (int(part) for part in match.groups())
        if year < 100:
            year += 2000
        if first > 12 and second <= 12:
            day, month = first, second
        elif second > 12 and first <= 12:
            day, month = second, first
        else:
            # Insurance documents in this product are day-first unless the
            # first component cannot be a day.
            day, month = first, second
        return _iso_date(year, month, day)

    match = re.search(r"\b(\d{1,2})\s+([A-Za-z]{3,9})\s+(\d{2,4})\b", value)
    if match:
        day = int(match.group(1))
        month = MONTHS.get(match.group(2).lower())
        year = int(match.group(3))
        if year < 100:
            year += 2000
        if month:
            return _iso_date(year, month, day)

    match = re.search(r"\b([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{2,4})\b", value)
    if match:
        month = MONTHS.get(match.group(1).lower())
        day = int(match.group(2))
        year = int(match.group(3))
        if year < 100:
            year += 2000
        if month:
            return _iso_date(year, month, day)
    return None


def _iso_date(year: int, month: int, day: int) -> str | None:
    try:
        return date(year, month, day).isoformat()
    except ValueError:
        return None


def _detect_currency(text: str) -> str:
    for pattern, code in CURRENCY_PATTERNS:
        if pattern.search(text):
            return code
    return ""


def _parse_amount(text: str) -> tuple[float | None, str]:
    currency = _detect_currency(text)
    pattern = re.compile(
        r"(?i)(?:INR|RS\.?|USD|EUR|GBP|AED|SAR|₹|\$|€|£)?\s*"
        r"([0-9][0-9,]*(?:\.[0-9]+)?)\s*"
        r"(crore|lakhs?|lacs?|million|mn|billion|thousand|k)?"
    )
    for match in pattern.finditer(text):
        raw_number = match.group(1)
        if not raw_number or len(raw_number.replace(",", "").replace(".", "")) < 2:
            continue
        try:
            amount = float(raw_number.replace(",", ""))
        except ValueError:
            continue
        unit = (match.group(2) or "").lower()
        multiplier = {
            "crore": 10_000_000,
            "lakh": 100_000,
            "lakhs": 100_000,
            "lac": 100_000,
            "lacs": 100_000,
            "million": 1_000_000,
            "mn": 1_000_000,
            "billion": 1_000_000_000,
            "thousand": 1_000,
            "k": 1_000,
        }.get(unit, 1)
        return amount * multiplier, currency
    return None, currency


def _normalise_policy_number(value: str) -> str:
    return _single_line(value, 120).strip(".,;:")


def _page_for(pages: list[PageText], offset: int) -> int:
    if not pages:
        return 1
    for page in pages:
        if page.start <= offset <= page.end:
            return page.number
    return pages[-1].number


def _evidence(field: str, match: re.Match[str], pages: list[PageText], base: int, method: str) -> dict[str, Any]:
    absolute = base + match.start()
    return {
        "field": field,
        "page": _page_for(pages, absolute),
        "text": _clean(match.group(0), 240),
        "method": method,
    }


def _method_for_span(pages: list[PageText], start: int, end: int) -> str:
    methods = {
        page.method
        for page in pages
        if page.start < end and page.end > start
    }
    if methods == {"ocr"}:
        return "ocr"
    if methods == {"text"}:
        return "text"
    return "mixed"


def _section(text: str, heading: re.Pattern[str], limit: int = 1800) -> str:
    match = heading.search(text)
    if not match:
        return ""
    start = match.end()
    end = min(len(text), start + limit)
    following = SECTION_RE.search(text, start)
    if following and following.start() < end:
        end = following.start()
    return _clean(text[start:end], limit)


def _extract_page_texts(data: bytes) -> list[PageText]:
    try:
        document = pymupdf.open(stream=data, filetype="pdf")
    except Exception as exc:  # noqa: BLE001 - PyMuPDF raises several types
        raise InsuranceError(422, "The PDF could not be opened; it may be corrupted.") from exc

    try:
        if document.needs_pass:
            raise InsuranceError(422, "Password-protected PDFs are not supported.")
        if document.page_count == 0:
            raise InsuranceError(422, "The PDF has no pages.")
        if document.page_count > settings.insurance_max_pages:
            raise InsuranceError(
                422,
                f"The PDF has {document.page_count} pages; the limit is "
                f"{settings.insurance_max_pages}.",
            )

        pages: list[PageText] = []
        offset = 0
        for index, page in enumerate(document):
            text = page.get_text("text") or ""
            method = "text"
            if len(text.strip()) < settings.insurance_ocr_min_chars:
                if pytesseract is None:
                    raise InsuranceError(
                        422,
                        "This PDF needs OCR, but the OCR engine is not installed.",
                    )
                try:
                    pixmap = page.get_pixmap(dpi=settings.insurance_ocr_dpi)
                    image = Image.frombytes(
                        "RGB", (pixmap.width, pixmap.height), pixmap.samples
                    )
                    ocr_text = pytesseract.image_to_string(
                        image, lang=settings.insurance_ocr_lang
                    )
                except Exception as exc:  # noqa: BLE001
                    raise InsuranceError(
                        422, f"OCR failed on page {index + 1}: {exc}"
                    ) from exc
                if len(ocr_text.strip()) > len(text.strip()):
                    text = ocr_text
                    method = "ocr"
            cleaned = text
            pages.append(
                PageText(
                    number=index + 1,
                    text=cleaned,
                    method=method,
                    start=offset,
                    end=offset + len(cleaned),
                )
            )
            offset += len(cleaned) + 1
        return pages
    finally:
        document.close()


def _policy_starts(full_text: str) -> list[int]:
    heading_starts: set[int] = {
        match.start() for match in POLICY_HEADING_RE.finditer(full_text)
    }

    number_starts: list[int] = []
    seen: set[str] = set()
    for match in POLICY_NO_RE.finditer(full_text):
        value = _normalise_policy_number(match.group(1))
        key = value.upper()
        if not value or not any(character.isdigit() for character in value):
            continue
        if key in {"NUMBER", "NO", "POLICY"} or key in seen:
            continue
        seen.add(key)
        number_starts.append(match.start())

    # A policy heading and its number normally sit within a few lines of each
    # other. Keep the heading as the boundary and drop the nearby number so a
    # single policy is not split in two.
    starts = set(heading_starts)
    for start in number_starts:
        if any(0 <= start - heading <= 600 for heading in heading_starts):
            continue
        starts.add(start)

    if starts:
        return sorted(starts)

    # Last resort for documents without an obvious heading or policy number:
    # accept a line that names a policy type.
    offset = 0
    for line in full_text.splitlines(keepends=True):
        stripped = line.strip()
        if stripped and any(pattern.search(stripped) for pattern, _ in TYPE_PATTERNS):
            starts.add(offset)
        offset += len(line)
    return sorted(starts)


def _split_segments(full_text: str) -> list[tuple[int, int]]:
    starts = _policy_starts(full_text)
    if len(starts) < 2:
        return [(0, len(full_text))]
    boundaries = [0, *starts[1:]]
    segments: list[tuple[int, int]] = []
    for index, start in enumerate(boundaries):
        end = boundaries[index + 1] if index + 1 < len(boundaries) else len(full_text)
        if end > start:
            segments.append((start, end))
    return segments or [(0, len(full_text))]


def _extract_policy(
    full_text: str, start: int, end: int, pages: list[PageText]
) -> dict[str, Any]:
    text = full_text[start:end]
    method = _method_for_span(pages, start, end)
    evidence: list[dict[str, Any]] = []

    def labelled(pattern: re.Pattern[str], field: str) -> str:
        match = pattern.search(text)
        if not match:
            return ""
        evidence.append(_evidence(field, match, pages, start, method))
        return _single_line(match.group(1), 240)

    policy_number_match = POLICY_NO_RE.search(text)
    policy_number = ""
    if policy_number_match:
        policy_number = _normalise_policy_number(policy_number_match.group(1))
        evidence.append(
            _evidence("policyNumber", policy_number_match, pages, start, method)
        )

    insurer = labelled(INSURER_LABEL_RE, "insurer")
    if not insurer:
        match = INSURER_NAME_RE.search(text)
        if match:
            insurer = _single_line(match.group(1), 160)
            evidence.append(_evidence("insurer", match, pages, start, method))

    policy_name = labelled(POLICY_NAME_RE, "policyName")
    if not policy_name:
        for line in text.splitlines():
            candidate = line.strip()
            if (
                6 <= len(candidate) <= 120
                and re.search(r"(?i)\b(?:policy|insurance|cover)\b", candidate)
                and candidate.isupper()
            ):
                policy_name = _clean(candidate, 160)
                break

    policy_type = ""
    for pattern, label in TYPE_PATTERNS:
        if pattern.search(text):
            policy_type = label
            break

    coverage_text = ""
    coverage_match = COVERAGE_RE.search(text)
    if coverage_match:
        coverage_text = _single_line(coverage_match.group(1), 160)
        evidence.append(
            _evidence("coverageLimit", coverage_match, pages, start, method)
        )
    # Only parse a labelled coverage line. Searching the whole document can
    # mistake a policy number or premium for a sum insured.
    coverage_limit, currency = _parse_amount(coverage_text)
    if coverage_limit is None:
        coverage_text = ""
        currency = ""

    valid_from = ""
    valid_to = ""
    from_match = VALID_FROM_RE.search(text)
    to_match = VALID_TO_RE.search(text)
    if from_match:
        valid_from = _parse_date(from_match.group(1)) or ""
        if valid_from:
            evidence.append(_evidence("validFrom", from_match, pages, start, method))
    if to_match:
        valid_to = _parse_date(to_match.group(1)) or ""
        if valid_to:
            evidence.append(_evidence("validTo", to_match, pages, start, method))
    if not (valid_from and valid_to):
        period = PERIOD_RE.search(text)
        if period:
            valid_from = valid_from or _parse_date(period.group(1)) or ""
            valid_to = valid_to or _parse_date(period.group(2)) or ""
            if period:
                evidence.append(_evidence("validFrom", period, pages, start, method))

    insured_party = labelled(INSURED_RE, "insuredParty")
    project_details = labelled(PROJECT_RE, "projectDetails")

    coverage_conditions = _section(text, CONDITIONS_RE)
    exclusions = _section(text, EXCLUSIONS_RE)
    other_info = _section(text, OTHER_RE)

    if coverage_conditions:
        evidence.append(
            {
                "field": "coverageConditions",
                "page": _page_for(pages, start),
                "text": coverage_conditions[:240],
                "method": method,
            }
        )
    if exclusions:
        evidence.append(
            {
                "field": "exclusions",
                "page": _page_for(pages, start),
                "text": exclusions[:240],
                "method": method,
            }
        )
    if other_info:
        evidence.append(
            {
                "field": "otherInfo",
                "page": _page_for(pages, start),
                "text": other_info[:240],
                "method": method,
            }
        )

    fields = {
        "insurer": insurer,
        "policyName": policy_name,
        "policyNumber": policy_number,
        "policyType": policy_type,
        "coverageLimit": coverage_limit,
        "currency": currency,
        "validFrom": valid_from,
        "validTo": valid_to,
        "insuredParty": insured_party,
        "projectDetails": project_details,
        "coverageConditions": coverage_conditions,
        "exclusions": exclusions,
        "otherInfo": other_info,
    }
    missing_fields = [
        label for key, label in FIELD_LABELS.items() if not fields.get(key)
    ]

    source_pages: list[int] = []
    for page in pages:
        if page.start < end and page.end > start:
            source_pages.append(page.number)

    notes: list[str] = []
    if method in {"ocr", "mixed"}:
        notes.append(
            "This policy was read with OCR; verify numbers and dates against the source PDF."
        )
    if not policy_number:
        notes.append("No policy number was detected; confirm this is a distinct policy.")
    if not valid_from or not valid_to:
        notes.append("The validity period was not fully detected.")
    if not coverage_limit:
        notes.append("The coverage amount was not recognised; enter it from the policy document.")

    return {
        **fields,
        "sourcePages": source_pages,
        "sourceText": _clean(text, 4000),
        "fieldEvidence": evidence,
        "missingFields": missing_fields,
        "extractionNotes": notes,
    }


def extract_policies(data: bytes, content_type: str | None = None) -> dict[str, Any]:
    """Extract one or more policy candidates from a PDF byte string."""
    if content_type and content_type.split(";")[0].strip().lower() != "application/pdf":
        raise InsuranceError(415, "Only PDF documents are supported.")
    if not data:
        raise InsuranceError(400, "The uploaded PDF is empty.")
    if not data.lstrip().startswith(b"%PDF-"):
        raise InsuranceError(400, "File content is not a valid PDF document.")
    if len(data) > settings.max_insurance_bytes:
        raise InsuranceError(
            413,
            f"The PDF is too large ({len(data) / 1024 / 1024:.1f} MB); the limit is "
            f"{settings.max_insurance_bytes / 1024 / 1024:.0f} MB.",
        )

    pages = _extract_page_texts(data)
    full_text = "\n".join(page.text for page in pages)
    if len(full_text.strip()) < 20:
        raise InsuranceError(
            422, "No readable text or OCR result was found in the PDF."
        )

    segments = _split_segments(full_text)
    policies = [
        _extract_policy(full_text, start, end, pages)
        for start, end in segments
        if full_text[start:end].strip()
    ]
    if not policies:
        raise InsuranceError(422, "No insurance policy could be identified in the PDF.")

    used_ocr = any(page.method == "ocr" for page in pages)
    method = "ocr" if used_ocr and all(p.method == "ocr" for p in pages) else (
        "mixed" if used_ocr else "text"
    )
    return {
        "document": {
            "pageCount": len(pages),
            "usedOcr": used_ocr,
            "extractionMethod": method,
            "pages": [
                {
                    "page": page.number,
                    "method": page.method,
                    "characterCount": len(page.text),
                }
                for page in pages
            ],
            "policyCount": len(policies),
        },
        "policies": policies,
    }


__all__ = ["InsuranceError", "extract_policies"]

from __future__ import annotations

import io

import pymupdf
import pytest
from PIL import Image, ImageDraw

from app.services import insurance


def make_policy_pdf(pages: list[list[str]]) -> bytes:
    document = pymupdf.open()
    for lines in pages:
        page = document.new_page()
        y = 60
        for line in lines:
            page.insert_text((50, y), line, fontsize=11)
            y += 20
    data = document.tobytes()
    document.close()
    return data


CAR_PAGE = [
    "CONTRACTOR'S ALL RISK INSURANCE POLICY",
    "Insurer: SafeBuild Insurance Co. Ltd.",
    "Policy No: CAR/2026/00123",
    "Policy Name: Contractor's All Risk Policy",
    "Sum Insured: INR 50,00,000",
    "Period of Insurance: From 01/04/2026 to 31/03/2027",
    "Insured: Skyline Builders Pvt Ltd",
    "Project: Skyline Residential Towers, Hyderabad",
    "SCOPE OF COVER",
    "Accidental damage to the insured construction works.",
    "EXCLUSIONS",
    "War, nuclear risk and wilful misconduct are excluded.",
]

WC_PAGE = [
    "WORKMEN COMPENSATION INSURANCE POLICY",
    "Insurance Company: SecureWork Assurance Ltd.",
    "Policy Number: WC-2026-7788",
    "Coverage Amount: INR 10,00,000",
    "Valid from 01-04-2026 to 31-03-2027",
    "Policy Holder: Skyline Builders Pvt Ltd",
]


def test_extracts_multiple_policies_from_combined_pdf():
    data = make_policy_pdf([CAR_PAGE, WC_PAGE])
    result = insurance.extract_policies(data, "application/pdf")

    assert result["document"]["pageCount"] == 2
    assert result["document"]["policyCount"] == 2
    assert result["document"]["usedOcr"] is False

    car, wc = result["policies"]
    assert car["insurer"] == "SafeBuild Insurance Co. Ltd."
    assert car["policyNumber"] == "CAR/2026/00123"
    assert car["policyType"] == "Contractor's All Risk"
    assert car["coverageLimit"] == 5_000_000
    assert car["currency"] == "INR"
    assert car["validFrom"] == "2026-04-01"
    assert car["validTo"] == "2027-03-31"
    assert car["insuredParty"] == "Skyline Builders Pvt Ltd"
    assert car["sourcePages"] == [1]
    assert "War" in car["exclusions"]

    assert wc["insurer"] == "SecureWork Assurance Ltd."
    assert wc["policyNumber"] == "WC-2026-7788"
    assert wc["policyType"] == "Workmen Compensation"
    assert wc["coverageLimit"] == 1_000_000
    assert wc["sourcePages"] == [2]


def test_reports_missing_fields_without_inventing_values():
    data = make_policy_pdf(
        [
            [
                "PUBLIC LIABILITY INSURANCE POLICY",
                "Insurer: Example Assurance Ltd.",
                "Policy No: PL-001",
            ]
        ]
    )
    result = insurance.extract_policies(data, "application/pdf")
    policy = result["policies"][0]

    assert policy["coverageLimit"] is None
    assert policy["currency"] == ""
    assert policy["validFrom"] == ""
    assert policy["validTo"] == ""
    assert "Coverage amount" in policy["missingFields"]
    assert "Policy expiry date" in policy["missingFields"]
    assert policy["extractionNotes"]


def test_uses_ocr_for_image_only_pdf():
    image = Image.new("RGB", (1600, 900), "white")
    draw = ImageDraw.Draw(image)
    lines = [
        "CONTRACTOR'S ALL RISK INSURANCE POLICY",
        "Insurer: SafeBuild Insurance Co. Ltd.",
        "Policy No: CAR/2026/00123",
        "Sum Insured: INR 5000000",
        "Period of Insurance: From 01/04/2026 to 31/03/2027",
    ]
    y = 80
    for line in lines:
        draw.text((70, y), line, fill="black")
        y += 120

    buffer = io.BytesIO()
    image.save(buffer, format="PNG")
    document = pymupdf.open()
    page = document.new_page(width=1600, height=900)
    page.insert_image(pymupdf.Rect(0, 0, 1600, 900), stream=buffer.getvalue())
    data = document.tobytes()
    document.close()

    result = insurance.extract_policies(data, "application/pdf")
    assert result["document"]["usedOcr"] is True
    assert result["document"]["extractionMethod"] == "ocr"
    assert result["document"]["policyCount"] >= 1
    assert result["policies"][0]["extractionNotes"][0].startswith("This policy was read with OCR")


def test_rejects_non_pdf_and_empty_payloads():
    with pytest.raises(insurance.InsuranceError) as empty:
        insurance.extract_policies(b"", "application/pdf")
    assert empty.value.status_code == 400

    with pytest.raises(insurance.InsuranceError) as fake:
        insurance.extract_policies(b"not a pdf", "application/pdf")
    assert fake.value.status_code == 400

    with pytest.raises(insurance.InsuranceError) as wrong_type:
        insurance.extract_policies(b"%PDF-1.7", "text/plain")
    assert wrong_type.value.status_code == 415


def test_rejects_corrupt_pdf():
    with pytest.raises(insurance.InsuranceError) as error:
        insurance.extract_policies(b"%PDF-1.7\nthis is not a real pdf", "application/pdf")
    assert error.value.status_code == 422


def test_rejects_password_protected_pdf():
    document = pymupdf.open()
    page = document.new_page()
    page.insert_text((50, 60), "CONTRACTOR'S ALL RISK INSURANCE POLICY")
    page.insert_text((50, 90), "Policy No: CAR/2026/00123")
    data = document.tobytes(encryption=pymupdf.PDF_ENCRYPT_AES_256, owner_pw="owner", user_pw="secret")
    document.close()

    with pytest.raises(insurance.InsuranceError) as error:
        insurance.extract_policies(data, "application/pdf")
    assert error.value.status_code == 422
    assert "Password" in error.value.message

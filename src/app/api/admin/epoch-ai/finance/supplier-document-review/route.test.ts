import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { getServerSession } from "next-auth";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { readSupplierContractFile } from "@/lib/storage/supplierContractFileStorage";
import { readPdfTextRows } from "@/lib/documents/pdfTextRows";
import { readWordDocument } from "@/lib/documents/readOfficeDocument";

import { POST } from "./route";

vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/rate-limit", () => ({ checkRateLimit: vi.fn() }));

vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: vi.fn() },
    supplier: { findUnique: vi.fn() },
    supplierContract: {
      findFirst: vi.fn(),
      findMany: vi.fn(),
    },
  },
}));

vi.mock("@/lib/storage/supplierContractFileStorage", () => ({
  readSupplierContractFile: vi.fn(),
}));

vi.mock("@/lib/documents/pdfTextRows", () => ({
  readPdfTextRows: vi.fn(),
}));

vi.mock("@/lib/documents/readOfficeDocument", () => ({
  readWordDocument: vi.fn(),
}));

const fixture = {
  id: "fictional-contract",
  title: "Fictional registered contract",
  status: "ACTIVE",
  version: 1,
  originalFileName: "contract.pdf",
  documentUrl: "fictional-private-storage",
  fileSize: 100,
};

const review = {
  action: "REVIEW",
  supplierId: "fictional-supplier",
  contractId: fixture.id,
};

const list = {
  action: "LIST",
  supplierId: "fictional-supplier",
};

function request(
  body: unknown = review,
  origin = "https://www.epochjourneys.com",
) {
  return new Request(
    "https://www.epochjourneys.com/api/admin/epoch-ai/finance/supplier-document-review",
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        origin,
      },
      body: JSON.stringify(body),
    },
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "production");
  vi.stubEnv(
    "EPOCH_ALLOWED_ORIGINS",
    "https://www.epochjourneys.com",
  );

  vi.mocked(getServerSession).mockResolvedValue({
    user: { id: "fictional-admin", role: "ADMIN" },
  } as never);

  vi.mocked(db.user.findUnique).mockResolvedValue({
    role: "ADMIN",
    status: "ACTIVE",
  } as never);

  vi.mocked(checkRateLimit).mockReturnValue({
    allowed: true,
  } as never);

  vi.mocked(db.supplier.findUnique).mockResolvedValue({
    name: "Fictional Test Hotel",
    type: "HOTEL",
    hotelGroup: null,
    legalName: "Fictional Existing Company",
    taxNumber: "PT123456789",
    address: null,
    postalCode: null,
    website: null,
    email: null,
    phone: null,
  } as never);
  vi.mocked(db.supplierContract.findFirst)
    .mockResolvedValue(fixture as never);

  vi.mocked(db.supplierContract.findMany)
    .mockResolvedValue([fixture] as never);

  vi.mocked(readSupplierContractFile)
    .mockResolvedValue(Buffer.from("fictional file"));

  vi.mocked(readPdfTextRows).mockResolvedValue([
    [["INVOICE"], ["Confidential fictional supplier text"]],
  ]);

  vi.mocked(readWordDocument).mockResolvedValue([
    {
      blocks: [
        { text: "Hotel Contract" },
        { rows: [["Room", "Fictional price"]] },
      ],
    },
  ]);
});

afterEach(() => vi.unstubAllEnvs());

describe("Local stored supplier document review", () => {
  it("rejects unauthenticated requests", async () => {
    vi.mocked(getServerSession).mockResolvedValue(null);

    expect((await POST(request())).status).toBe(401);
    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("rejects inactive administrators", async () => {
    vi.mocked(db.user.findUnique).mockResolvedValue({
      role: "ADMIN",
      status: "INACTIVE",
    } as never);

    expect((await POST(request())).status).toBe(403);
    expect(db.supplierContract.findFirst).not.toHaveBeenCalled();
  });

  it("rejects untrusted origins", async () => {
    expect((await POST(
      request(review, "https://untrusted.example"),
    )).status).toBe(403);

    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("rejects arbitrary storage locations in requests", async () => {
    expect((await POST(request({
      ...review,
      documentUrl: "https://untrusted.example",
    }))).status).toBe(400);

    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("requires the correct supplier-contract relationship", async () => {
    vi.mocked(db.supplierContract.findFirst)
      .mockResolvedValue(null);

    expect((await POST(request())).status).toBe(404);

    expect(db.supplierContract.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: fixture.id,
          supplierId: review.supplierId,
        },
      }),
    );

    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("lists metadata without revealing storage locations", async () => {
    const response = await POST(request(list));
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(result.contracts[0].hasStoredFile).toBe(true);
    expect(result.contracts[0]).not.toHaveProperty("documentUrl");
    expect(result.contentsExamined).toBe(false);
    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("limits the contract list", async () => {
    vi.mocked(db.supplierContract.findMany).mockResolvedValue(
      Array.from({ length: 11 }, (_, index) => ({
        ...fixture,
        id: `fictional-${index}`,
      })) as never,
    );

    const result = await (await POST(request(list))).json();

    expect(result.contracts).toHaveLength(10);
    expect(result.truncated).toBe(true);
  });

  it("detects an invoice registered as a contract", async () => {
    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.reviewStatus).toBe("CLASSIFICATION_PREVIEW");
    expect(result.classification.suggestedKind).toBe("INVOICE");
    expect(result.classification.registrationReview)
      .toBe("POSSIBLE_MISMATCH");
    expect(result.externalAiUsed).toBe(false);
    expect(result.automaticAction).toBe(false);
    expect(JSON.stringify(result))
      .not.toContain("Confidential fictional supplier text");
  });

  it("reviews DOCX document headings", async () => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue({
      ...fixture,
      originalFileName: "contract.docx",
    } as never);

    const result = await (await POST(request())).json();

    expect(result.classification.suggestedKind).toBe("CONTRACT");
    expect(readWordDocument).toHaveBeenCalledOnce();
  });

  it("reports unsupported legacy document formats", async () => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue({
      ...fixture,
      originalFileName: "contract.doc",
    } as never);

    const result = await (await POST(request())).json();

    expect(result.reviewStatus).toBe("UNSUPPORTED_FORMAT");
    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("checks registered file size before retrieval", async () => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue({
      ...fixture,
      fileSize: 4 * 1024 * 1024 + 1,
    } as never);

    const result = await (await POST(request())).json();

    expect(result.reviewStatus).toBe("SIZE_LIMIT");
    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });

  it("checks actual file size before parsing", async () => {
    vi.mocked(readSupplierContractFile).mockResolvedValue(
      Buffer.alloc(4 * 1024 * 1024 + 1),
    );

    const result = await (await POST(request())).json();

    expect(result.reviewStatus).toBe("SIZE_LIMIT");
    expect(readPdfTextRows).not.toHaveBeenCalled();
  });

  it("reports unreadable files without guessing", async () => {
    vi.mocked(readPdfTextRows)
      .mockRejectedValue(new Error("Fictional parsing error"));

    const result = await (await POST(request())).json();

    expect(result.reviewStatus).toBe("UNREADABLE");
    expect(result.classification).toBeNull();
  });

  it("does not disclose private storage errors", async () => {
    vi.mocked(readSupplierContractFile).mockRejectedValue(
      new Error("Fictional private storage details"),
    );

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("private storage details");
  });

  it("returns local information candidates without exposing full document text", async () => {
    vi.mocked(readPdfTextRows).mockResolvedValue([
      [
        ["INVOICE"],
        ["Supplier VAT: PT123456789"],
        ["Customer VAT: BG987654321"],
        ["Email: contact@example.com"],
        ["Fictional confidential unrelated paragraph"],
      ],
    ]);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(200);

    expect(result.supplierInformation.candidates)
      .toHaveLength(2);

    expect(result.supplierInformation.candidates)
      .toContainEqual({
        field: "taxNumber",
        value: "PT123456789",
        attribution: "SUPPLIER_LABEL",
        sourceLine: 2,
      });

    expect(result.supplierInformation.candidates)
      .toContainEqual({
        field: "email",
        value: "contact@example.com",
        attribution: "UNASSIGNED",
        sourceLine: 4,
      });

    expect(result.supplierInformation.customerFieldsExcluded)
      .toBe(1);

    expect(result.supplierInformation.supplierIdentityVerified)
      .toBe(false);

    expect(result.supplierInformation.automaticAction)
      .toBe(false);

    expect(JSON.stringify(result))
      .not.toContain("BG987654321");

    expect(JSON.stringify(result))
      .not.toContain("Fictional confidential unrelated paragraph");
  });

  it("returns no information extraction for unreadable documents", async () => {
    vi.mocked(readPdfTextRows)
      .mockRejectedValue(new Error("Fictional parsing failure"));

    const result = await (await POST(request())).json();

    expect(result.reviewStatus).toBe("UNREADABLE");
    expect(result.supplierInformation).toBeNull();
  });

  it("does not invent information when no labelled fields exist", async () => {
    const result = await (await POST(request())).json();

    expect(result.supplierInformation.candidates).toEqual([]);
    expect(result.supplierInformation.automaticAction).toBe(false);
  });

  it("compares extracted information with the correct CRM record", async () => {
    vi.mocked(readPdfTextRows).mockResolvedValue([
      [
        ["INVOICE"],
        ["Supplier legal name: Fictional Different Company"],
        ["Supplier VAT: PT 123 456 789"],
        ["Supplier email: office@example.com"],
      ],
    ]);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(200);

    expect(db.supplier.findUnique).toHaveBeenCalledWith({
      where: { id: review.supplierId },
      select: {
        name: true,
        type: true,
        hotelGroup: {
          select: {
            id: true,
            name: true,
          },
        },
        legalName: true,
        taxNumber: true,
        address: true,
        postalCode: true,
        website: true,
        email: true,
        phone: true,
      },
    });

    expect(result.crmComparison.summary).toEqual({
      notRecorded: 1,
      textMatches: 1,
      possibleDiscrepancies: 1,
    });

    expect(result.crmComparison.comparisons[0])
      .toMatchObject({
        field: "legalName",
        currentValue: "Fictional Existing Company",
        status: "POSSIBLE_DISCREPANCY",
        ownershipVerified: false,
      });

    expect(result.crmComparison.comparisons[1])
      .toMatchObject({
        field: "taxNumber",
        status: "TEXT_MATCH",
        ownershipVerified: false,
      });

    expect(result.crmComparison.comparisons[2])
      .toMatchObject({
        field: "email",
        currentValue: null,
        status: "NOT_RECORDED",
      });

    expect(result.crmComparison.automaticAction)
      .toBe(false);
  });

  it("does not report missing fields when the CRM record is absent", async () => {
    vi.mocked(db.supplier.findUnique)
      .mockResolvedValue(null);

    const response = await POST(request());

    expect(response.status).toBe(404);
    expect(await response.json())
      .not.toHaveProperty("crmComparison");
  });

  it("does not disclose CRM lookup errors", async () => {
    vi.mocked(db.supplier.findUnique)
      .mockRejectedValue(new Error("Fictional private database details"));

    const response = await POST(request());

    expect(response.status).toBe(500);
    expect(await response.text())
      .not.toContain("private database details");
  });

  it("does not compare CRM fields for unreadable documents", async () => {
    vi.mocked(readPdfTextRows)
      .mockRejectedValue(new Error("Fictional parsing failure"));

    const result = await (await POST(request())).json();

    expect(result.crmComparison).toBeNull();
    expect(db.supplier.findUnique).not.toHaveBeenCalled();
  });

  it("does not access CRM values when the contract relationship fails", async () => {
    vi.mocked(db.supplierContract.findFirst)
      .mockResolvedValue(null);

    expect((await POST(request())).status).toBe(404);
    expect(db.supplier.findUnique).not.toHaveBeenCalled();
  });

  it("returns the registered commercial group without suppressing legal discrepancies", async () => {
    vi.mocked(db.supplier.findUnique).mockResolvedValue({
      name: "Fictional Test Hotel",
      type: "HOTEL",
      hotelGroup: {
        id: "fictional-group",
        name: "Fictional Hotel Group",
      },
      legalName: "Fictional Hotel Group",
      taxNumber: "PT123456789",
      address: null,
      postalCode: null,
      website: null,
      email: null,
      phone: null,
    } as never);

    vi.mocked(readPdfTextRows).mockResolvedValue([
      [
        ["INVOICE"],
        ["Supplier legal name: Fictional Legal Company"],
      ],
    ]);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(200);

    expect(result.supplierIdentityContext).toEqual({
      supplierName: "Fictional Test Hotel",
      supplierType: "HOTEL",
      registeredLegalName: "Fictional Hotel Group",
      hotelGroup: {
        id: "fictional-group",
        name: "Fictional Hotel Group",
      },
      source: "REGISTERED_SUPPLIER_CRM",
      commercialAffiliationOnly: true,
      legalIdentityVerified: false,
      paymentBeneficiaryVerified: false,
      administratorReviewRequired: true,
      automaticAction: false,
    });

    expect(result.crmComparison.comparisons[0]).toMatchObject({
      field: "legalName",
      status: "POSSIBLE_DISCREPANCY",
      ownershipVerified: false,
    });

    expect(result.externalAiUsed).toBe(false);
    expect(result.automaticAction).toBe(false);
  });

  it("does not invent a commercial group for an unaffiliated hotel", async () => {
    vi.mocked(readPdfTextRows).mockResolvedValue([
      [["INVOICE"]],
    ]);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.supplierIdentityContext).toMatchObject({
      supplierName: "Fictional Test Hotel",
      supplierType: "HOTEL",
      hotelGroup: null,
      legalIdentityVerified: false,
      automaticAction: false,
    });
  });

  it("does not expose a Hotel Group affiliation for a non-hotel supplier", async () => {
    vi.mocked(db.supplier.findUnique).mockResolvedValue({
      name: "Fictional Restaurant",
      type: "RESTAURANT",
      legalName: null,
      hotelGroup: {
        id: "unexpected-group",
        name: "Unexpected Group",
      },
    } as never);

    vi.mocked(readPdfTextRows).mockResolvedValue([
      [["INVOICE"]],
    ]);

    const response = await POST(request());
    const result = await response.json();

    expect(response.status).toBe(200);
    expect(result.supplierIdentityContext).toMatchObject({
      supplierType: "RESTAURANT",
      hotelGroup: null,
      legalIdentityVerified: false,
    });
  });

  it("handles contract records without stored documents", async () => {
    vi.mocked(db.supplierContract.findFirst).mockResolvedValue({
      ...fixture,
      documentUrl: null,
    } as never);

    expect((await POST(request())).status).toBe(404);
    expect(readSupplierContractFile).not.toHaveBeenCalled();
  });
});
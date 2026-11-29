import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "./[id]/send-agent-client-pdf/route";
import { GET } from "@/app/api/b2b/custom-requests/[id]/quotes/[quoteId]/pdf/route";

const mocks = vi.hoisted(() => ({
  actor: vi.fn(),
  findQuote: vi.fn(),
  findAgentQuote: vi.fn(),
  readPdf: vi.fn(),
  send: vi.fn(),
  createActivity: vi.fn(),
  updateQuote: vi.fn(),
  updateRequest: vi.fn(),
  transaction: vi.fn(),
}));

vi.mock("@/lib/security/getCurrentApiActor", () => ({ getCurrentApiActor: mocks.actor }));
vi.mock("@/lib/quotes/approvalReadiness", () => ({
  checkQuoteApprovalReadiness: () => ({ ready: true }),
}));
vi.mock("@/lib/storage/agentQuotePdfStorage", () => ({ readPrivateAgentQuotePdf: mocks.readPdf }));
vi.mock("resend", () => ({ Resend: class { emails = { send: mocks.send }; } }));
vi.mock("@/lib/db", () => ({
  db: {
    quote: { findUnique: mocks.findQuote, findFirst: mocks.findAgentQuote },
    $transaction: mocks.transaction,
  },
}));

const request = { id: "request-1", userId: "agent-1", status: "NEW", requestReference: "CR-01" };
const quote = {
  id: "quote-1", status: "FINALIZED", agentId: "agent-1", requestId: request.id, request,
  activities: [],
  agentClientPdfUrl: "saved-snapshot-1", quoteReference: "Q-01",
  recipientName: "A & B", recipientEmail: "agent@example.com",
};
const bytes = Buffer.from("%PDF-mocked proposal");

function sendProposal() {
  return POST(new NextRequest("https://epoch.example/api/quotes/quote-1/send-agent-client-pdf", { method: "POST" }),
    { params: Promise.resolve({ id: quote.id }) });
}

function downloadProposal() {
  return GET(new Request("https://epoch.example/agent-pdf"),
    { params: Promise.resolve({ id: request.id, quoteId: quote.id }) });
}

describe("Agent quotation delivery", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("RESEND_API_KEY", "test-key");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://epoch.example");
    mocks.actor.mockResolvedValue({ actor: { id: "admin-1", role: "ADMIN" } });
    mocks.findQuote.mockResolvedValue(quote);
    mocks.readPdf.mockResolvedValue(bytes);
    mocks.send.mockResolvedValue({ data: { id: "resend-message-1" }, error: null });
    mocks.createActivity.mockResolvedValue({ count: 1 });
    mocks.updateQuote.mockResolvedValue({ count: 1 });
    mocks.transaction.mockImplementation((work: (tx: unknown) => unknown) => work({
      quoteActivity: { createMany: mocks.createActivity },
      quote: { updateMany: mocks.updateQuote },
      customTourRequest: { updateMany: mocks.updateRequest },
    }));
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("attaches the saved PDF and records the quote and request as sent after provider acceptance", async () => {
    expect((await sendProposal()).status).toBe(200);
    expect(mocks.readPdf).toHaveBeenCalledWith("saved-snapshot-1", quote.id);
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({
      to: "agent@example.com",
      html: expect.stringContaining('https://epoch.example/b2b/custom-requests/request-1'),
      attachments: [expect.objectContaining({ content: bytes.toString("base64") })],
    }), { idempotencyKey: expect.stringMatching(/^epoch-agent-proposal\//) });
    expect(mocks.send.mock.calls[0][0].html).toContain("A &amp; B");
    expect(mocks.createActivity).toHaveBeenCalledWith({
      data: expect.objectContaining({
        id: "agent-proposal-resend-message-1", quoteId: quote.id, action: "SENT",
        meta: expect.objectContaining({ deliveryKind: "AGENT_PROPOSAL", pdfPath: "saved-snapshot-1" }),
      }),
      skipDuplicates: true,
    });
    expect(mocks.updateQuote).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ status: "SENT", sentById: "admin-1" }),
    }));
    expect(mocks.updateRequest).toHaveBeenCalledWith({
      where: { id: request.id, status: { in: ["NEW", "IN_REVIEW"] } },
      data: { status: "QUOTED" },
    });
  });

  it("keeps unsendable quotes and rejected email out of the sent workflow", async () => {
    mocks.findQuote.mockResolvedValueOnce({ ...quote, status: "DRAFT" });
    expect((await sendProposal()).status).toBe(400);
    mocks.findQuote.mockResolvedValueOnce({ ...quote, agentId: "other-agent" });
    expect((await sendProposal()).status).toBe(409);
    expect(mocks.send).not.toHaveBeenCalled();

    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.send.mockResolvedValueOnce({ data: null, error: { message: "Rejected" } });
    expect((await sendProposal()).status).toBe(500);
    expect(mocks.transaction).not.toHaveBeenCalled();
  });

  it("reuses the same delivery key after an accepted email could not be recorded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mocks.transaction.mockRejectedValueOnce(new Error("Database unavailable"));
    expect((await sendProposal()).status).toBe(503);
    expect((await sendProposal()).status).toBe(200);
    expect(mocks.send.mock.calls[0][1]).toEqual(mocks.send.mock.calls[1][1]);
  });

  it("serves the emailed snapshot only through the owning agent's request", async () => {
    mocks.actor.mockResolvedValue({ actor: { id: "agent-1", role: "AGENT" } });
    mocks.findAgentQuote.mockResolvedValue({
      id: quote.id, agentClientPdfUrl: "new-unsent-snapshot",
      activities: [{ meta: { pdfPath: "saved-snapshot-1" } }],
    });
    const response = await downloadProposal();
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("private, no-store");
    expect(await response.text()).toBe(bytes.toString());
    expect(mocks.readPdf).toHaveBeenCalledWith("saved-snapshot-1", quote.id);
    expect(mocks.findAgentQuote).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: quote.id,
        status: { in: ["SENT", "ACCEPTED", "CONVERTED"] },
        request: { is: { id: request.id, userId: "agent-1", status: { not: "CANCELLED" } } },
      }),
    }));

    mocks.readPdf.mockClear();
    mocks.actor.mockResolvedValue({ actor: { id: "other-agent", role: "AGENT" } });
    mocks.findAgentQuote.mockResolvedValue(null);
    expect((await downloadProposal()).status).toBe(404);
    expect(mocks.readPdf).not.toHaveBeenCalled();
  });
});

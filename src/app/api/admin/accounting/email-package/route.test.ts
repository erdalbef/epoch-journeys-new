import { beforeEach, describe, expect, it, vi } from "vitest";

const { getServerSession, buildAccountingPackage, sendEmail, updatePeriod } = vi.hoisted(() => ({
  getServerSession: vi.fn(),
  buildAccountingPackage: vi.fn(),
  sendEmail: vi.fn(),
  updatePeriod: vi.fn(),
}));
vi.mock("server-only", () => ({}));
vi.mock("next-auth", () => ({ getServerSession }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/db", () => ({ db: { accountingPeriod: { update: updatePeriod } } }));
vi.mock("@/lib/accounting/buildAccountingPackage", () => ({ buildAccountingPackage }));
vi.mock("@/lib/email/sendEmail", () => ({ sendEmail }));

import { POST } from "./route";

function sendRequest() {
  return new Request("https://www.epochjourneys.com/api/admin/accounting/email-package", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      year: 2026, month: 11,
      recipients: ["accountant@example.com"],
      subject: "Accounting documents",
      message: "Please find the package attached.",
    }),
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  getServerSession.mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
  sendEmail.mockResolvedValue(true);
});

describe("sending accounting packages with advisory findings", () => {
  it("sends the available ZIP and reports unavailable files to the administrator", async () => {
    const buffer = Buffer.from("available ZIP");
    buildAccountingPackage
      .mockResolvedValueOnce({
        fileName: "part-1.zip", buffer, documentCount: 2, includedFileCount: 1,
        missingFiles: ["missing.pdf"], reconstructedStatements: ["statement.pdf"],
      })
      .mockRejectedValueOnce(new Error("Accounting ZIP Part 2 has no documents."));

    const response = await POST(sendRequest());

    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true,
      attachmentCount: 1,
      warnings: [expect.stringContaining("unavailable"), expect.stringContaining("reconstructed")],
      unavailableFiles: ["missing.pdf"],
    });
    expect(buildAccountingPackage).toHaveBeenCalledWith({ year: 2026, month: 11, part: 1, strict: false });
    expect(sendEmail).toHaveBeenCalledWith(expect.objectContaining({
      attachments: [{ filename: "part-1.zip", content: buffer }],
    }));
    expect(sendEmail.mock.calls[0][0].html).not.toContain("missing.pdf");
    expect(updatePeriod).toHaveBeenCalledTimes(1);
  });

  it("sends the other part when one ZIP fails to compile", async () => {
    buildAccountingPackage
      .mockRejectedValueOnce(new Error("Test archive failure"))
      .mockResolvedValueOnce({
        fileName: "part-2.zip", buffer: Buffer.from("available ZIP"),
        includedFileCount: 1, documentCount: 1, missingFiles: [], reconstructedStatements: [],
      });
    const response = await POST(sendRequest());
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      ok: true, warnings: [expect.stringContaining("Part 1 could not be compiled")],
    });
    expect(sendEmail).toHaveBeenCalledTimes(1);
  });
});

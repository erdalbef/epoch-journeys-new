import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RequestForm from "@/app/(b2b)/b2b/custom-requests/new/page";
import ReceiptPage from "@/app/(b2b)/b2b/custom-requests/[id]/page";
import { GET as getTour } from "@/app/api/b2b/tours/[id]/route";
import { POST } from "./route";

const { session, getActor, findUser, findTour, createRequest, findRequest, sendEmail } = vi.hoisted(() => ({
  session: vi.fn(),
  getActor: vi.fn(),
  findUser: vi.fn(),
  findTour: vi.fn(),
  createRequest: vi.fn(),
  findRequest: vi.fn(),
  sendEmail: vi.fn(),
}));

vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("next/navigation", async (importOriginal) => ({
  ...await importOriginal<typeof import("next/navigation")>(),
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/security/getCurrentApiActor", () => ({ getCurrentApiActor: getActor }));
vi.mock("@/lib/email/sendEmail", () => ({ sendEmail }));
vi.mock("@/lib/db", () => ({
  db: {
    user: { findUnique: findUser },
    tour: { findFirst: findTour },
    customTourRequest: { create: createRequest, findFirst: findRequest },
  },
}));

const tour = {
  id: "balkans", title: "Balkans Pilgrimage", destinations: ["Sarajevo", "Belgrade"],
  duration: 13, startingPrice: null, currency: "EUR",
};
const agent = {
  id: "agent-1", role: "AGENT", approved: true, status: "ACTIVE",
  email: "agent@example.com", fullName: "Test Agent", travelAgency: "Test Agency",
};

function submit(payload: object) {
  return POST(new Request("https://epoch.example/api/b2b/custom-requests", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }));
}

describe("Agent quote request and confirmation", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal("React", React);
    vi.stubEnv("QUOTE_REQUEST_ADMIN_EMAIL", "quotes@example.com");
    session.mockResolvedValue({ user: agent });
    getActor.mockResolvedValue({ actor: { id: agent.id, role: agent.role } });
    findTour.mockResolvedValue(tour);
    findUser.mockResolvedValue(agent);
    createRequest.mockImplementation(async ({ data }) => ({
      ...data, id: "request-7", createdAt: new Date("2026-11-28T12:00:00Z"),
    }));
    sendEmail.mockResolvedValue({ data: { id: "notification-1" }, error: null });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("shows the optional parish input and loads the selected published tour", async () => {
    const html = renderToStaticMarkup(React.createElement(RequestForm));
    expect(html).toContain("Parish / Group Name (Optional)");
    expect(html).toContain('name="groupName"');

    const response = await getTour(
      new Request("https://epoch.example/api/b2b/tours/balkans"),
      { params: Promise.resolve({ id: tour.id }) },
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ tour: { id: tour.id, title: tour.title } });
    expect(findTour).toHaveBeenCalledWith(expect.objectContaining({
      where: { id: tour.id, isPublished: true },
    }));
  });

  it("saves the parish and month with the request, sends both notices and displays the parish on the exact receipt", async () => {
    const response = await submit({
      tourId: tour.id, userId: "unrelated-agent", estimatedPax: 30,
      groupName: "  St. Anne & St. Mary Parish  ", datesFlexible: true,
      notes: "Preferred travel month: 2027-05\nMass preference: Daily Mass",
      dailyMassRequested: true, guideLanguage: "English",
    });
    expect(response.status).toBe(201);
    const result = await response.json();
    const { data } = createRequest.mock.calls[0][0];
    expect(data).toMatchObject({
      tourId: tour.id, title: tour.title, userId: agent.id, estimatedPax: 30,
      groupName: "St. Anne & St. Mary Parish", startDate: null, datesFlexible: true,
      dailyMassRequested: true, guideLanguage: "English",
    });
    expect(sendEmail.mock.calls.map(([email]) => email.to)).toEqual([
      "agent@example.com", "quotes@example.com",
    ]);
    for (const [email] of sendEmail.mock.calls) {
      expect(email.subject).toContain(result.requestReference);
      expect(email.html).toContain("St. Anne &amp; St. Mary Parish");
      expect(email.html).toContain("2027-05");
      expect(email.html).toContain('src="cid:epoch-journeys-compass"');
      expect(email.attachments).toEqual([expect.objectContaining({
        filename: "epoch-compass-logo.png", contentId: "epoch-journeys-compass", content: expect.any(Buffer),
      })]);
      expect(email.html).toContain('href="https://epochjourneys.com/" style="color:#ffffff;');
      expect(email.html).toContain('bgcolor="#14263f"');
    }

    findRequest.mockResolvedValue({ ...data, id: result.id, createdAt: new Date(result.createdAt), quotes: [] });
    const receipt = await ReceiptPage({ params: Promise.resolve({ id: result.id }) });
    expect(findRequest).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "request-7", userId: agent.id } }));
    const html = renderToStaticMarkup(receipt);
    expect(html).toContain(result.requestReference);
    expect(html).toContain("Parish / Group Name");
    expect(html).toContain("St. Anne &amp; St. Mary Parish");
    expect(html).toContain("2027-05");
    expect(html).not.toContain("Open quotation PDF");

    findRequest.mockResolvedValue({
      ...data, id: result.id, status: "QUOTED", createdAt: new Date(result.createdAt),
      quotes: [{ id: "quote-1", quoteReference: "Q-1", clientDocumentTitle: "Balkans Pilgrimage" }],
    });
    const quotedReceipt = renderToStaticMarkup(await ReceiptPage({ params: Promise.resolve({ id: result.id }) }));
    expect(quotedReceipt).toContain('/api/b2b/custom-requests/request-7/quotes/quote-1/pdf');
    expect(quotedReceipt).toContain("Open quotation PDF");
  });

  it("keeps the saved request and attempts the Admin notice when agent email fails", async () => {
    sendEmail.mockRejectedValueOnce(new Error("Email unavailable"));
    vi.spyOn(console, "error").mockImplementation(() => {});
    const response = await submit({ destination: "Rome", estimatedPax: 20 });
    expect(response.status).toBe(201);
    expect(createRequest.mock.calls[0][0].data.groupName).toBeNull();
    expect(sendEmail).toHaveBeenCalledTimes(2);
    expect(sendEmail.mock.calls[1][0].to).toBe("quotes@example.com");
    expect(sendEmail.mock.calls[1][0].html).toMatch(/Journey<\/td><td[^>]*>Rome<\/td>/);
  });

  it("rejects access by an inactive agent or a request ID outside the agent's account", async () => {
    getActor.mockResolvedValueOnce({ response: Response.json({ message: "Access denied." }, { status: 403 }) });
    expect((await submit({ tourId: tour.id })).status).toBe(403);
    expect(createRequest).not.toHaveBeenCalled();

    findRequest.mockResolvedValue(null);
    await expect(ReceiptPage({ params: Promise.resolve({ id: "other-request" }) }))
      .rejects.toMatchObject({ digest: "NEXT_HTTP_ERROR_FALLBACK;404" });
    expect(findRequest).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "other-request", userId: agent.id } }));
  });
});

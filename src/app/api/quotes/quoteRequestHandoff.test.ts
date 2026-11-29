import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import NewQuotePage from "@/app/(admin)/admin/quotes/new/page";
import AdminQuoteRequests from "@/app/(admin)/admin/custom-requests/page";
import LegacyQuoteRequests from "@/app/(admin)/admin/quote-requests/page";
import LegacyRequestDetail from "@/app/(admin)/admin/quote-requests/[id]/page";
import AgentDashboard from "@/app/(b2b)/b2b/dashboard/page";
import { POST } from "./route";

const {
  session, loadTours, loadRequest, listAgents, loadAgent, createQuote,
  dashboardAgent, countRequests, listRequests, findDraft, lockRequest, transaction, renderQuoteForm,
} = vi.hoisted(() => ({
  session: vi.fn(),
  loadTours: vi.fn(),
  loadRequest: vi.fn(),
  listAgents: vi.fn(),
  loadAgent: vi.fn(),
  createQuote: vi.fn(),
  dashboardAgent: vi.fn(),
  countRequests: vi.fn(),
  listRequests: vi.fn(),
  findDraft: vi.fn(),
  lockRequest: vi.fn(),
  transaction: vi.fn(),
  renderQuoteForm: vi.fn(() => null),
}));

vi.mock("next-auth", () => ({ getServerSession: session }));
vi.mock("@/lib/authOptions", () => ({ authOptions: {} }));
vi.mock("@/lib/quote-queries", () => ({ getToursForQuoteForm: loadTours }));
vi.mock("@/components/quotes/QuoteCreateForm", () => ({ default: renderQuoteForm }));
vi.mock("@/lib/db", () => ({
  db: {
    customTourRequest: { findUnique: loadRequest, count: countRequests, findMany: listRequests },
    user: { findMany: listAgents, findFirst: loadAgent, findUnique: dashboardAgent },
    booking: { findMany: vi.fn().mockResolvedValue([]) },
    quote: { create: createQuote },
    $transaction: transaction,
  },
}));

const sourceRequest = {
  quotes: [], id: "request-1", requestReference: "CR-1", userId: "agent-1",
  title: null, destination: "Turkey", destinations: [], tourId: null,
  groupName: "St. Anne Parish", groupLeaderName: null,
  estimatedPax: 25, complimentaryPlaces: 2,
  startDate: new Date("2026-12-09T00:00:00Z"), endDate: new Date("2026-12-23T00:00:00Z"),
  alternativeStartDate: null, durationDays: null, datesFlexible: false,
  needsFlights: true, landOnly: false, dailyMassRequested: true, priestTraveling: true,
  guideLanguage: "English", specialChurchRequests: "House of the Virgin Mary",
  accommodationLevel: null, roomPreference: null, singleRooms: null,
  doubleRooms: null, twinRooms: null, tripleRooms: null,
  extensionRequest: null, specialRequests: "Triple room requested",
  notes: "International flight departure airport/city: Newark\nMass preference: Daily Mass",
};

function newQuote(params: { requestId?: string; tourId?: string }) {
  return NewQuotePage({ searchParams: Promise.resolve(params) });
}

function save(payload: Record<string, unknown>) {
  return POST(new Request("https://epoch.example/api/quotes", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  }));
}

describe("Admin quote request handoff", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("React", React);
    session.mockResolvedValue({ user: { id: "admin-1", role: "ADMIN" } });
    loadTours.mockResolvedValue([{ id: "tour-1", title: "Existing Tour" }]);
    loadRequest.mockResolvedValue(sourceRequest);
    listAgents.mockResolvedValue([{ id: "agent-1", email: "agent@example.com" }]);
    loadAgent.mockResolvedValue({ id: "agent-1", email: "agent@example.com" });
    createQuote.mockResolvedValue({ id: "quote-1" });
    findDraft.mockResolvedValue(null);
    lockRequest.mockResolvedValue([{ id: "request-1" }]);
    transaction.mockImplementation((work: (tx: unknown) => unknown) => work({
      $queryRaw: lockRequest,
      quote: { findFirst: findDraft, create: createQuote },
    }));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("offers Prepare Quote on both request lists and routes old detail links to the current workflow", async () => {
    listRequests.mockResolvedValue([{
      ...sourceRequest, status: "NEW", createdAt: new Date("2026-11-28T20:52:00Z"),
      user: { email: "agent@example.com" }, selectedQuote: null, quotes: [],
    }]);

    const currentPage = await AdminQuoteRequests({ searchParams: Promise.resolve({}) });
    for (const page of [currentPage, await LegacyQuoteRequests()]) {
      const html = renderToStaticMarkup(page);
      expect(html).toContain('href="/admin/quotes/new?requestId=request-1"');
      expect(html).toContain("Prepare Quote");
    }

    await expect(LegacyRequestDetail({ params: Promise.resolve({ id: "request-1" }) }))
      .rejects.toMatchObject({ digest: expect.stringContaining("/admin/custom-requests/request-1") });
  });

  it("loads a tailor-made request, retains its dates and group breakdown, and shows its requirements", async () => {
    const html = renderToStaticMarkup(await newQuote({ requestId: "request-1", tourId: "tour-1" }));

    expect(loadRequest).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "request-1" } }));
    expect(renderQuoteForm).toHaveBeenCalledWith(expect.objectContaining({
      initialTourId: undefined,
      sourceRequest: expect.objectContaining({
        id: "request-1", reference: "CR-1", agentId: "agent-1", title: "Turkey Pilgrimage",
        startDate: "2026-12-09", endDate: "2026-12-23", payingPilgrims: 23, complimentaryPlaces: 2,
      }),
    }), undefined);
    expect(html).toContain("St. Anne Parish");
    expect(html).toContain("Newark");
    expect(html).toContain("House of the Virgin Mary");
    expect(html).toContain("Triple room requested");
  });

  it("uses the requested tour and preserves month-only requests without filling specific dates", async () => {
    loadRequest.mockResolvedValue({
      ...sourceRequest, tourId: "tour-1", startDate: null, endDate: null, datesFlexible: true,
      notes: "Preferred travel month: 2027-05",
    });
    const html = renderToStaticMarkup(await newQuote({ requestId: "request-1" }));

    expect(renderQuoteForm).toHaveBeenCalledWith(expect.objectContaining({
      initialTourId: "tour-1",
      sourceRequest: expect.objectContaining({ startDate: "", endDate: "" }),
    }), undefined);
    expect(html).toContain("2027-05");
  });

  it("keeps the non-request quote form available and rejects an unknown source request", async () => {
    renderToStaticMarkup(await newQuote({ tourId: "tour-1" }));
    expect(loadRequest).not.toHaveBeenCalled();
    expect(renderQuoteForm).toHaveBeenCalledWith(expect.objectContaining({
      initialTourId: "tour-1", sourceRequest: undefined,
    }), undefined);

    loadRequest.mockResolvedValue(null);
    await expect(newQuote({ requestId: "missing" })).rejects.toMatchObject({
      digest: "NEXT_HTTP_ERROR_FALLBACK;404",
    });
    expect((await save({ requestId: "missing" })).status).toBe(404);
    expect(createQuote).not.toHaveBeenCalled();
  });

  it("shows only the signed-in agent's pending requests on the dashboard", async () => {
    session.mockResolvedValue({ user: { id: "agent-1", role: "AGENT" } });
    dashboardAgent.mockResolvedValue({ id: "agent-1", role: "AGENT", approved: true, status: "ACTIVE" });
    countRequests.mockResolvedValueOnce(2).mockResolvedValueOnce(0);
    const html = renderToStaticMarkup(await AgentDashboard());
    expect(countRequests).toHaveBeenCalledWith({
      where: expect.objectContaining({
        userId: "agent-1",
        status: { in: ["NEW", "IN_REVIEW"] },
        quotes: { none: {
          status: { not: "CANCELLED" },
          OR: [{ sentAt: { not: null } }, { status: { in: ["SENT", "ACCEPTED", "CONVERTED"] } }],
        } },
      }),
    });
    expect(html).toContain("2 quote requests awaiting a quotation");
    expect(renderToStaticMarkup(await AgentDashboard())).not.toContain("agent-quote-requests");
  });

  it("reopens the saved draft and reuses it if a second tab submits the new form", async () => {
    const draft = { id: "quote-1", status: "DRAFT", quoteNumber: 123 };
    loadRequest.mockResolvedValue({ ...sourceRequest, quotes: [draft] });
    listRequests.mockResolvedValue([{ ...sourceRequest, quotes: [draft], status: "NEW", createdAt: new Date(), user: null }]);
    const page = renderToStaticMarkup(await AdminQuoteRequests({ searchParams: Promise.resolve({}) }));
    expect(page).toContain("Resume Draft");
    expect(page).toContain('href="/admin/quotes/quote-1/edit"');
    await expect(newQuote({ requestId: "request-1" })).rejects.toMatchObject({
      digest: expect.stringContaining("/admin/quotes/quote-1/edit"),
    });

    findDraft.mockResolvedValue(draft);
    const result = await save({ requestId: "request-1", title: "Second tab" });
    expect(await result.json()).toMatchObject({ ok: true, reusedDraft: true, quote: { id: "quote-1" } });
    expect(lockRequest).toHaveBeenCalled();
    expect(createQuote).not.toHaveBeenCalled();
  });

  it("saves the draft on the original request for the correct agent", async () => {
    const result = await save({ requestId: "request-1", purpose: "TOUR_SETUP", title: "Turkey Pilgrimage" });
    expect(result.status).toBe(200);
    expect(createQuote).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({
        requestId: "request-1", agentId: "agent-1", purpose: "CUSTOM_REQUEST", status: "DRAFT",
      }),
    }));
    expect((await save({ requestId: "request-1", agentId: "another-agent" })).status).toBe(400);
    expect(createQuote).toHaveBeenCalledTimes(1);
  });
});

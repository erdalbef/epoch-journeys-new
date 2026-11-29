import { describe, expect, it } from "vitest";
import { buildAgentClientQuotePdfData } from "./buildAgentClientQuotePdfData";

const quote = {
  quoteNumber: 11298334, quoteReference: "Q-11298334",
  title: "France Pilgrimage", clientDocumentTitle: null,
  recipientName: null, recipientEmail: null, currency: "EUR", validUntil: null,
  clientSinglePrice: null, clientDoubleTwinPrice: null, clientTriplePrice: null,
  clientIncludes: null, clientExcludes: null, paymentPolicy: null, cancellationPolicy: null,
  clientOfferNotes: null, termsAndNotes: null, quoteBuilderSummary: null,
};

describe("Agent quotation PDF", () => {
  it("carries the request's preferred month without setting dates or inventing a complimentary allocation", () => {
    const pdf = buildAgentClientQuotePdfData({
      ...quote,
      request: { notes: "Preferred travel month: 2027-06\r\nOther note." },
      quoteBuilderSummary: {
        payingPassengers: 35, freePassengers: 0,
        complimentarySetup: { complimentaryMode: "MANUAL", useFreePlaceRule: true, freePlaceRatio: 10 },
      },
    });
    expect(pdf.preferredTravelPeriod).toBe("June 2027");
    expect(pdf.startDate).toBeNull();
    expect(pdf.endDate).toBeNull();
    expect(pdf.totalPassengers).toBe(35);
    expect(pdf.complimentaryPolicy).toBe("This quotation includes 0 complimentary places for this group.");
  });

  it("keeps an unnumbered tour overview separate and prefers real days in the detailed itinerary", () => {
    const overview = "Arrive in Paris, continue to Chartres and conclude in Lourdes.";
    const pdf = buildAgentClientQuotePdfData({
      ...quote, tour: { overviewItinerary: overview },
      quoteBuilderSummary: { briefItinerary: overview, startDate: "2027-06-10" },
    });
    expect(pdf.journeyOverview).toBe(overview);
    expect(pdf.briefItinerary).toEqual([]);

    const fromDetailed = buildAgentClientQuotePdfData({
      ...quote, tour: { overviewItinerary: overview, itinerary: "### **Day 1**: Paris\n### **Day 2**: Chartres" },
      quoteBuilderSummary: { briefItinerary: overview, startDate: "2027-06-10" },
    });
    expect(fromDetailed.journeyOverview).toBeNull();
    expect(fromDetailed.briefItinerary).toEqual([
      { dayNumber: 1, dateLabel: "Jun 10, 2027 - Thursday", details: "Paris" },
      { dayNumber: 2, dateLabel: "Jun 11, 2027 - Friday", details: "Chartres" },
    ]);
  });

  it("prints the saved rate for a custom group size and leaves out tiers with no prices", () => {
    const pdf = buildAgentClientQuotePdfData({
      ...quote, clientSinglePrice: 1425, clientDoubleTwinPrice: 1175,
      quoteBuilderSummary: {
        payingPassengers: 33, pricingMode: "CALCULATED",
        paxPricingRows: [
          { paxCount: 20 },
          { paxCount: 25, manualDoubleTwinPrice: 1300 },
          { paxCount: 35, calculatedDoubleTwinPrice: 1100 },
        ],
      },
    });
    expect(pdf.paxPricingRows).toEqual([
      { paxCount: 33, singlePrice: 1425, doubleTwinPrice: 1175, triplePrice: 0 },
      { paxCount: 35, singlePrice: 0, doubleTwinPrice: 1100, triplePrice: 0 },
    ]);
  });
});

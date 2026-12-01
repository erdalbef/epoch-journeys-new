import { describe, expect, it } from "vitest";
import { findUsableQuotePreparationRates } from "./epochQuotePreparation";
import { convertHotelRateToEuro, parseEcbEuroRates } from "./hotelQuoteExchange";
import { applyHotelDinnerChoice, quoteHotelSnapshot, type QuoteSupplierHotelResult } from "./hotelQuoteSelection";

const feed = `<?xml version="1.0"?>
<gesmes:Envelope><Cube><Cube time='2026-11-30'>
  <Cube currency='SEK' rate='11.2320'/>
  <Cube currency='DKK' rate='7.4736'/>
</Cube></Cube></gesmes:Envelope>`;
const reference = parseEcbEuroRates(feed, Date.parse("2026-12-01T12:00:00Z"));

const offer = {
  supplier: { id: "hotel", name: "Hotel" },
  service: { id: "accommodation", city: "Jönköping" },
  rate: {
    id: "double-twin", currency: "SEK", amount: 1260, staySpecific: true,
    dinnerAmount: 595, porterageAmount: 250, beveragePackageAmount: 220,
    singleSupplement: null, tripleReduction: null,
    cityTaxAmount: 18, cityTaxCurrency: "SEK", cityTaxUnit: "PER_PERSON_PER_NIGHT",
    cityTaxIncluded: false, minimumNights: null,
  },
  rateValidity: "VALID_FOR_REQUEST",
  requiresReconfirmation: false,
  effectiveCost: {
    currency: "SEK", singlePerPersonPerNight: 1180, doubleTwinPerPersonPerNight: 648, triplePerPersonPerNight: null,
    singleStatus: "COMPLETE", doubleTwinStatus: "COMPLETE", tripleStatus: "INCOMPLETE",
  },
} as QuoteSupplierHotelResult;

describe("EUR hotel quotation conversion", () => {
  it("reads dated currency units per EUR and rejects old, future or malformed feeds", () => {
    expect(reference).toEqual({ date: "2026-11-30", unitsPerEuro: { SEK: 11.232, DKK: 7.4736 } });
    expect(parseEcbEuroRates(feed, Date.parse("2026-12-08T00:00:00Z"))).toBeNull();
    expect(parseEcbEuroRates(feed, Date.parse("2026-11-29T00:00:00Z"))).toBeNull();
    expect(parseEcbEuroRates("<html>Unavailable</html>")).toBeNull();
  });

  it("converts the eligible quote costs and freezes the rate basis without altering the source offer", () => {
    const converted = convertHotelRateToEuro(offer, reference);
    expect(converted.rate).toMatchObject({
      id: "double-twin", currency: "EUR", amount: 112.18, dinnerAmount: 52.97,
      porterageAmount: 22.26, beveragePackageAmount: 19.59, cityTaxAmount: 1.6, cityTaxCurrency: "EUR",
    });
    expect(offer.rate).toMatchObject({ currency: "SEK", amount: 1260, cityTaxAmount: 18, dinnerAmount: 595 });
    expect(findUsableQuotePreparationRates([converted], {city: "Jönköping", nights: 2}, "EUR")).toEqual([converted]);
    expect(quoteHotelSnapshot(converted, "Jönköping")).toMatchObject({
      supplierRateId: "double-twin",
      supplierRateCurrency: "EUR",
      supplierRateExchange: {source: "ECB", sourceCurrency: "SEK", unitsPerEuro: 11.232, date: "2026-11-30"},
      doubleTwinPerPerson: 57.69, triplePerPerson: 0,
    });
  });

  it("converts both dinner choices and switches between each HB total and the original B&B prices", () => {
    const converted = convertHotelRateToEuro({...offer, dinnerChoices: [
      {label: "Three-course dinner", dinnerPerPerson: 595, singlePerPerson: 1775, doubleTwinPerPerson: 1225, triplePerPerson: 1148.33},
      {label: "Two-course dinner", dinnerPerPerson: 695, singlePerPerson: 1875, doubleTwinPerPerson: 1325, triplePerPerson: 1248.33},
    ]}, reference);
    const snapshot = quoteHotelSnapshot(converted, "Jönköping");
    const [threeCourse, twoCourse] = snapshot.supplierDinnerChoices ?? [];
    expect(threeCourse).toMatchObject({dinnerPerPerson: 52.97, singlePerPerson: 158.03, doubleTwinPerPerson: 109.06, triplePerPerson: 102.24});
    expect(twoCourse).toMatchObject({dinnerPerPerson: 61.88, doubleTwinPerPerson: 117.97});
    expect(applyHotelDinnerChoice(snapshot, threeCourse)).toMatchObject({
      supplierSelectedDinnerChoice: "Three-course dinner", supplierSelectedMealBasis: "HB",
      doubleTwinPerPerson: 109.06, supplierDinnerSelected: false, supplierDinnerMeals: 0,
    });
    expect(applyHotelDinnerChoice(snapshot, twoCourse).doubleTwinPerPerson).toBe(117.97);
    expect(applyHotelDinnerChoice(snapshot)).toMatchObject({supplierSelectedMealBasis: "BB", doubleTwinPerPerson: 57.69});
  });

  it("preserves unsupported currency, missing exchange rates and separately denominated city tax for review", () => {
    expect(convertHotelRateToEuro(offer, null)).toBe(offer);
    const unsupported = {...offer, rate: {...offer.rate, currency: "BAM"}, effectiveCost: {...offer.effectiveCost, currency: "BAM"}};
    expect(convertHotelRateToEuro(unsupported, reference)).toBe(unsupported);
    const mixedTax = {...offer, rate: {...offer.rate, cityTaxCurrency: "EUR"}, cityTaxNeedsReview: true};
    const converted = convertHotelRateToEuro(mixedTax, reference);
    expect(converted.rate.cityTaxAmount).toBe(18);
    expect(quoteHotelSnapshot(converted, "Jönköping").supplierCityTaxNeedsReview).toBe(true);
  });
});

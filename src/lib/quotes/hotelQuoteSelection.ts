import { z } from "zod";
import { supplierHotelSnapshot, type SupplierHotelResult } from "./supplierHotelSelection";

export type HotelQuoteExchange = {
  sourceCurrency: string;
  unitsPerEuro: number;
  date: string;
  source: "ECB";
};

const quoteHotelDinnerChoice = z.object({
  label: z.string().min(1).max(70),
  dinnerPerPerson: z.number().nonnegative(),
  singlePerPerson: z.number().nonnegative().nullable(),
  doubleTwinPerPerson: z.number().nonnegative().nullable(),
  triplePerPerson: z.number().nonnegative().nullable(),
});
export const quoteHotelDinnerChoices = z.array(quoteHotelDinnerChoice).max(2);
export type QuoteHotelDinnerChoice = z.infer<typeof quoteHotelDinnerChoice>;

type BaseRoomPrices = {
  supplierBaseSinglePerNight?: number;
  supplierBaseDoubleTwinPerNight?: number;
  supplierBaseTriplePerNight?: number;
};

export function applyHotelDinnerChoice(base: BaseRoomPrices, choice?: QuoteHotelDinnerChoice) {
  return {
    supplierSelectedDinnerChoice: choice?.label,
    supplierSelectedMealBasis: choice ? "HB" as const : "BB" as const,
    singlePerPerson: (choice ? choice.singlePerPerson : base.supplierBaseSinglePerNight) ?? 0,
    doubleTwinPerPerson: (choice ? choice.doubleTwinPerPerson : base.supplierBaseDoubleTwinPerNight) ?? 0,
    triplePerPerson: (choice ? choice.triplePerPerson : base.supplierBaseTriplePerNight) ?? 0,
    supplierDinnerSelected: false,
    supplierDinnerMeals: 0,
  };
}

export type QuoteSupplierHotelResult = SupplierHotelResult & {
  currencyConversion?: HotelQuoteExchange;
  dinnerChoices?: QuoteHotelDinnerChoice[];
  offerWarnings?: string[];
};

export function hotelQuoteExchangeLabel(exchange: HotelQuoteExchange) {
  return `FX estimate · 1 EUR = ${exchange.unitsPerEuro} ${exchange.sourceCurrency} · ${exchange.source} ${exchange.date}`;
}

export function quoteHotelSnapshot(result: QuoteSupplierHotelResult, destination: string) {
  return {
    ...supplierHotelSnapshot(result, destination),
    supplierOfferWarnings: result.offerWarnings ?? [],
    supplierRateExchange: result.currencyConversion,
    supplierDinnerChoices: result.dinnerChoices,
    supplierSelectedDinnerChoice: undefined,
    supplierCityTaxNeedsReview: result.cityTaxNeedsReview,
  };
}

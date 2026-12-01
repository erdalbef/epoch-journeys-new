import { supplierHotelSnapshot, type SupplierHotelResult } from "./supplierHotelSelection";

export type HotelQuoteExchange = {
  sourceCurrency: string;
  unitsPerEuro: number;
  date: string;
  source: "ECB";
};

export type QuoteSupplierHotelResult = SupplierHotelResult & {
  currencyConversion?: HotelQuoteExchange;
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
    supplierCityTaxNeedsReview: result.cityTaxNeedsReview,
  };
}

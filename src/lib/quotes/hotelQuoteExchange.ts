import type { HotelQuoteExchange, QuoteSupplierHotelResult } from "./hotelQuoteSelection";

const ecbDailyFeed = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";
const day = 86_400_000;

type EuroReferenceRates = {
  date: string;
  unitsPerEuro: Record<string, number>;
};

export function parseEcbEuroRates(xml: string, now = Date.now()): EuroReferenceRates | null {
  const date = xml.match(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>/)?.[1];
  if (!date) return null;
  const published = Date.parse(date + "T00:00:00Z");
  if (!Number.isFinite(published) || new Date(published).toISOString().slice(0, 10) !== date ||
      published > now || now - published >= 8 * day) return null;

  const unitsPerEuro: Record<string, number> = {};
  for (const [, currency, value] of xml.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/g)) {
    const rate = Number(value);
    if (Number.isFinite(rate) && rate > 0) unitsPerEuro[currency] = rate;
  }

  return Object.keys(unitsPerEuro).length ? { date, unitsPerEuro } : null;
}

export async function loadEcbEuroRates(): Promise<EuroReferenceRates | null> {
  try {
    const response = await fetch(ecbDailyFeed, {
      next: { revalidate: 3600 },
      signal: AbortSignal.timeout(4500),
    });
    return response.ok ? parseEcbEuroRates(await response.text()) : null;
  } catch {
    return null;
  }
}

export function convertHotelRateToEuro(result: QuoteSupplierHotelResult, reference: EuroReferenceRates | null): QuoteSupplierHotelResult {
  const { rate, effectiveCost } = result;
  const sourceCurrency = rate.currency.toUpperCase();
  const unitsPerEuro = reference?.unitsPerEuro[sourceCurrency];
  if (sourceCurrency === "EUR" || !reference || !unitsPerEuro || sourceCurrency !== effectiveCost.currency.toUpperCase()) return result;

  const roundToEuro = (amount: number) => Math.round((amount / unitsPerEuro + Number.EPSILON) * 100) / 100;
  const toEuro = (amount: number | null) => amount === null ? null : roundToEuro(amount);

  const sameTaxCurrency = !rate.cityTaxCurrency || rate.cityTaxCurrency.toUpperCase() === sourceCurrency;
  const currencyConversion: HotelQuoteExchange = {
    sourceCurrency,
    unitsPerEuro,
    date: reference.date,
    source: "ECB",
  };

  return {
    ...result,
    currencyConversion,
    dinnerChoices: result.dinnerChoices?.map(choice => ({
      label: choice.label,
      dinnerPerPerson: roundToEuro(choice.dinnerPerPerson),
      singlePerPerson: toEuro(choice.singlePerPerson),
      doubleTwinPerPerson: toEuro(choice.doubleTwinPerPerson),
      triplePerPerson: toEuro(choice.triplePerPerson),
    })),
    rate: {
      ...rate,
      currency: "EUR",
      amount: roundToEuro(rate.amount),
      dinnerAmount: toEuro(rate.dinnerAmount),
      porterageAmount: toEuro(rate.porterageAmount),
      beveragePackageAmount: toEuro(rate.beveragePackageAmount),
      singleSupplement: toEuro(rate.singleSupplement),
      tripleReduction: toEuro(rate.tripleReduction),
      cityTaxAmount: sameTaxCurrency ? toEuro(rate.cityTaxAmount) : rate.cityTaxAmount,
      cityTaxCurrency: sameTaxCurrency && rate.cityTaxCurrency ? "EUR" : rate.cityTaxCurrency,
    },
    effectiveCost: {
      ...effectiveCost,
      currency: "EUR",
      singlePerPersonPerNight: toEuro(effectiveCost.singlePerPersonPerNight),
      doubleTwinPerPersonPerNight: toEuro(effectiveCost.doubleTwinPerPersonPerNight),
      triplePerPersonPerNight: toEuro(effectiveCost.triplePerPersonPerNight),
    },
  };
}

"use client";

import DmcPackagePanel from "./create/DmcPackagePanel";
import { dmcRate, matchesGroup, packageTotal, singleExtra } from "@/lib/quotes/dmcPackage";
import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { calculateNetGroupPricing } from "@/lib/quotes/netGroupPricing";
import type { QuoteRequestHandoff } from "@/lib/quotes/quoteRequestHandoff";
import { buildGroupFinancialSummary } from "@/lib/quotes/groupFinancialSummary";
import { validateMealQuantities } from "@/lib/quotes/mealQuantityValidation";
import { calculateComplimentaryExpenses, type CompExpenseSettings } from "@/lib/quotes/complimentaryCosts";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import QuoteTemplatePicker, {
  type BuilderQuoteItem,
} from "./QuoteTemplatePicker";

import IncludesExcludesBuilder from "@/components/quotes/IncludesExcludesBuilder";
import PolicySelector from "@/components/quotes/PolicySelector";
import TermsSelector from "@/components/quotes/TermsSelector";
import QuoteValiditySection from "@/components/quotes/create/QuoteValiditySection";

import RecipientSection from "@/components/quotes/create/RecipientSection";
import GroupSetupSection from "@/components/quotes/create/GroupSetupSection";
import HotelsSection from "@/components/quotes/create/HotelsSection";
import EpochQuotePreparation, { type PreparedQuoteHotel } from "@/components/quotes/create/EpochQuotePreparation";
import QuotationWorkspace from "@/components/quotes/create/QuotationWorkspace";
import { quotationReview } from "@/lib/quotes/quotationReview";
import { suggestedItineraryQuoteDates, prepareItineraryHotelStays, quotePreparationDateRange } from "@/lib/quotes/epochQuotePreparation";
import { fetchQuoteBriefItinerary, labeledQuoteBriefItinerary } from "@/lib/quotes/briefItineraryDraft";
import { mergeItineraryDraftRows, prepareItineraryQuoteServices } from "@/lib/quotes/itineraryQuoteServices";
import type { HotelProcurementSchedule } from "@/lib/epoch-ai/hotelProcurementSchedule";
import { quoteHotelDinnerChoices, quoteHotelSnapshot, type HotelQuoteExchange, type QuoteHotelDinnerChoice } from "@/lib/quotes/hotelQuoteSelection";
import { isOperationalCostCategory, operationalDisplayBasis, readOperationalRateSource } from "@/lib/quotes/operationalSupplierRates";

import OperationalCostsSection, {
  type OperationalCostCategory,
  type OperationalCostMode,
  type OperationalCostRow,
  type OperationalCostScope,
  type OperationalPricingBasis,
} from "@/components/quotes/create/OperationalCostsSection";

import PricingControlsSection, {
  type MarkupMode,
  type PricingControls,
} from "@/components/quotes/create/PricingControlsSection";

import PassengerPricingSection from "@/components/quotes/create/PassengerPricingSection";
import GroupFinancialSummarySection from "@/components/quotes/create/GroupFinancialSummarySection";

import FixedCostsSection, {
  type FixedCostCategory,
  type FixedCostRow,
} from "@/components/quotes/create/FixedCostsSection";

import ComplimentaryTravelersSection, {
  type ComplimentarySetup,
} from "@/components/quotes/sections/ComplimentaryTravelersSection";

type TourOption = {
  id: string;
  title: string;
  category: string;
  startingPrice: number | null;
  currency: string;
  overviewItinerary: string | null;
  itinerary: string | null;
  destinations?: string[];
  inclusions?: string | null;
  exclusions?: string | null;
  hotelProcurementSchedule?: HotelProcurementSchedule | null;
};

type SeasonalRateReference = {
  id: string;
  season: string;
  validFrom: string;
  validTo: string;
  price: number;
  singleSupplement: number | null;
  tripleReduction: number | null;
  currency: string;
  minPax: number | null;
  notes: string | null;
};

type AgentOption = {
  id: string;
  agentCode: string | null;
  fullName: string | null;
  email: string;
  phone: string | null;
  travelAgency: string | null;
  website: string | null;
  commissionRate: number | null;
  partnerType: string;
  billingCompanyName: string | null;
  billingCompanyRegNo: string | null;
  billingTaxNumber: string | null;
  billingVatNumber: string | null;
  billingAddress: string | null;
  billingCity: string | null;
  billingState: string | null;
  billingPostalCode: string | null;
  billingCountry: string | null;
  billingContactName: string | null;
  billingEmail: string | null;
  billingEmailSecondary: string | null;
  billingPhone: string | null;
};

type QuoteItemRecord = {
  id: string;
  title: string;
  description: string | null;
  itemType: string;
  quantity: number;
  unitPrice: number;
  discountAmount: number;
  taxAmount: number;
  total: number;
  optional: boolean;
  sortOrder: number;
};

type PricingMode = "CALCULATED" | "MANUAL";

type QuotePurpose =
  | "CUSTOM_REQUEST"
  | "TOUR_SETUP";

type HotelRow = {
  hotelName: string;
  destination: string;
  nights: number;
  singlePerPerson: number;
  doubleTwinPerPerson: number;
  triplePerPerson: number;

  stayCheckIn?: string;
  stayCheckOut?: string;
  stayType:
    | "CORE"
    | "PRE"
    | "POST";

  /*
   * Optional supplier-rate snapshot.
   *
   * These fields let a saved quote remember which supplier/service/rate
   * was selected even if Supplier master data changes later.
   */
  supplierId?: string;
  supplierName?: string;
  supplierPreferred?: boolean;
  supplierServiceId?: string;
  supplierRateId?: string;
  supplierRateName?: string;
  supplierRateCurrency?: string;
  supplierRateExchange?: HotelQuoteExchange;
  supplierRateValidFrom?: string;
  supplierRateValidTo?: string;
  supplierRateValidity?:
    | "VALID_FOR_REQUEST"
    | "EXPIRED_ESTIMATE";
  supplierRateRequiresReconfirmation?: boolean;
  supplierOfferWarnings?: string[];
  supplierMealBasis?: string | null;
  // Frozen supplier cost components for BB/HB comparison.
  supplierSelectedMealBasis?: "BB" | "HB";
  supplierDinnerChoices?: QuoteHotelDinnerChoice[];
  supplierSelectedDinnerChoice?: string;
  supplierBaseSinglePerNight?: number;
  supplierBaseDoubleTwinPerNight?: number;
  supplierBaseTriplePerNight?: number;
  supplierDinnerIncluded?: boolean | null;
  supplierDinnerAmount?: number | null;
  supplierDinnerUnit?: string | null;
  supplierCityTaxCurrency?: string | null;
  supplierCityTaxUnit?: string | null;
  supplierCityTaxNeedsReview?: boolean;
  supplierCityTaxIncluded?: boolean | null;
  supplierCityTaxAmount?: number | null;
  supplierPorterageIncluded?: boolean | null;
  supplierBeveragePackageIncluded?: boolean | null;
  supplierBeveragePackageDescription?: string | null;
  supplierPorterageAvailable?: boolean | null;
  supplierPorterageAmount?: number | null;
  supplierPorterageUnit?: string | null;
  supplierBeveragePackageAmount?: number | null;
  supplierBeveragePackageUnit?: string | null;
  supplierDinnerSelected?: boolean;
  supplierDinnerMeals?: number;
  supplierPorterageSelected?: boolean;
  supplierBeverageSelected?: boolean;
  supplierBeverageMeals?: number;
};

type GroupSetup = {
  totalPassengers: number;
  freePassengers: number;
  startDate: string;
  endDate: string;
};

type PaxPricingRow = {
  paxCount: number;

  calculatedSinglePrice: number;
  calculatedDoubleTwinPrice: number;
  calculatedTriplePrice: number;

  manualSinglePrice: number;
  manualDoubleTwinPrice: number;
  manualTriplePrice: number;
};

type LegacyEntranceRow = {
  siteName?: string;
  amountPerPerson?: number;
};

type LegacyTipRow = {
  tipType?: string;
  amountPerDayPerPerson?: number;
  totalDays?: number;
  assignedPax?: number;
};

type LegacyOtherFixedRow = {
  label?: string;
  amountPerUnit?: number;
  quantity?: number;
};

type LegacyVariableCostRow = {
  label?: string;
  totalCost?: number;
  costBasis?:
    | "GROUP"
    | "PER_PERSON";
};

type LegacyStaffCostRow = {
  label?: string;
  dailyRate?: number;
  days?: number;
  hotelSinglePerNight?: number;
  nights?: number;
  mealsPerDay?: number;
  mealDays?: number;
  extras?: number;
};

type LegacyDriverCostRow = {
  label?: string;
  hotelSinglePerNight?: number;
  nights?: number;
  mealsPerDay?: number;
  mealDays?: number;
  extras?: number;
};

type LegacyFixedCostRow = {
  label?: string;
  category?: string;
  quantity?: number;
  unitCost?: number;
};

type SavedOperationalCostRow = Partial<Omit<OperationalCostRow, "category" | "supplierOperationalRate">> & {
  category?: string;
  supplierOperationalRate?: unknown;
  totalCost?: number;
};

type ComplimentaryConfig = ComplimentarySetup & CompExpenseSettings & {
  complimentaryMode?: "AUTOMATIC" | "MANUAL";
  manualComplimentaryPassengers?: number;
};

type QuoteBuilderSummary = {
  startDate?: string | null;
  endDate?: string | null;

  briefItinerary?: string | null;

  totalPassengers?: number;
  freePassengers?: number;
  payingPassengers?: number;

  complimentarySetup?: Partial<ComplimentaryConfig>;

  groupLeaderAllowanceTotal?: number;

  agentCommissionPercent?: number;

  markupMode?: MarkupMode;
  epochMarkupPercent?: number;
  epochMarkupPerPerson?: number;

  pricingMode?: PricingMode;

  paxPricingRows?: PaxPricingRow[];

  hotels?: HotelRow[];

  fixedCostRows?: LegacyFixedCostRow[];

  operationalCostRows?: SavedOperationalCostRow[];

  entranceRows?: LegacyEntranceRow[];
  tipRows?: LegacyTipRow[];
  otherFixedRows?: LegacyOtherFixedRow[];

  variableCostRows?: LegacyVariableCostRow[];

  tourManagerRows?: LegacyStaffCostRow[];
  guideRows?: LegacyStaffCostRow[];
  driverRows?: LegacyDriverCostRow[];
};

type InitialQuoteData = {
  id: string;

  title: string | null;

  recipientName: string | null;
  recipientEmail: string | null;

  agentId?: string | null;
  agentName?: string | null;

  internalNotes: string | null;
  termsAndNotes: string | null;

  currency: string;

  purpose: string;

  tourId: string | null;
  departureDateId: string | null;

  templateId?: string | null;

  quoteBuilderSummary?: unknown;

  items: QuoteItemRecord[];

  clientDocumentTitle?: string | null;

  clientSinglePrice?: number | null;
  clientDoubleTwinPrice?: number | null;
  clientTriplePrice?: number | null;

  clientIncludes?: string | null;
  clientExcludes?: string | null;

  paymentPolicy?: string | null;
  cancellationPolicy?: string | null;

  clientOfferNotes?: string | null;

  validUntil?: string | Date | null;

  availabilityNotes?: string | null;
  nextStepNotes?: string | null;
};

type Props = {
  tours: TourOption[];
  agents: AgentOption[];

  initialData?: InitialQuoteData;

  mode?: "create" | "edit";
  initialTourId?: string;
  guided?:boolean;
  sourceRequest?: QuoteRequestHandoff;
};

type GeneratedQuoteItemType =
  | "SERVICE"
  | "ACCOMMODATION"
  | "TRANSPORT"
  | "GUIDE"
  | "ACTIVITY"
  | "FLIGHT"
  | "FEE"
  | "DISCOUNT"
  | "CUSTOM";

const TEXTAREA_CLASS =
  "w-full min-h-[200px] resize-y rounded-md border p-4 text-sm leading-relaxed";

const VALID_FIXED_COST_CATEGORIES:
  FixedCostCategory[] = [
    "ENTRANCE",
    "LUNCH",
    "DINNER",
    "BOTTLED_WATER",
    "FLIGHT",
    "CRUISE",
    "TIPS",
    "PORTERAGE",
    "HEADSETS",
    "MASS_CHURCH",
    "LOCAL_TRANSPORT",
    "OTHER",
  ];

const DEFAULT_COMPLIMENTARY_SETUP:
  ComplimentaryConfig = {
    complimentaryMode: "AUTOMATIC",
    manualComplimentaryPassengers: 0,
    useFreePlaceRule: true,
    freePlaceRatio: 10,

    priestComplimentary: false,
    priestCount: 1,
    priestComplimentaryBasis: "USES_FREE_PLACE",

    groupLeaderComplimentary: false,
    groupLeaderCount: 1,
    groupLeaderComplimentaryBasis: "USES_FREE_PLACE",

    additionalFreePassengers: 0,

    groupLeaderAllowanceEnabled: false,
    groupLeaderAllowancePerPayingPax: 0,
  };

const DEFAULT_PRICING:
  PricingControls = {
    markupMode: "PERCENTAGE",
    epochMarkupPercent: 0,
    epochMarkupPerPerson: 0,
  };

function toNumber(
  value: unknown
): number {
  if (typeof value === "number") {
    return Number.isFinite(value)
      ? value
      : 0;
  }

  if (typeof value === "string") {
    const parsed = Number(value);

    return Number.isFinite(parsed)
      ? parsed
      : 0;
  }

  return 0;
}

function formatMoney(
  amount: number,
  currency = "EUR"
) {
  return new Intl.NumberFormat(
    "en-GB",
    {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    }
  ).format(amount);
}

function normalizeFixedCostCategory(
  value: unknown
): FixedCostCategory {
  if (typeof value !== "string") {
    return "OTHER";
  }

  if (value === "HOTEL") {
    return "OTHER";
  }

  if (
    VALID_FIXED_COST_CATEGORIES.includes(
      value as FixedCostCategory
    )
  ) {
    return value as FixedCostCategory;
  }

  return "OTHER";
}

function normalizeOperationalCategory(
  value: unknown
): OperationalCostCategory {
  return typeof value === "string" && isOperationalCostCategory(value)
    ? value
    : "ADDITIONAL_SERVICE";
}

function normalizeOperationalScope(
  value: unknown
): OperationalCostScope {
  if (
    value === "PRE" ||
    value === "POST"
  ) {
    return value;
  }

  return "CORE";
}

function normalizeOperationalCostMode(
  value: unknown
): OperationalCostMode {
  return value === "TOTAL"
    ? "TOTAL"
    : "DAILY";
}

function normalizeOperationalPricingBasis(
  value: unknown,
  category: OperationalCostCategory
): OperationalPricingBasis {
  if (
    value === "GROUP_TOTAL" ||
    value === "PER_PERSON" ||
    value === "PER_SERVICE" ||
    value === "PER_VEHICLE"
  ) {
    return value;
  }

  if (category === "TRANSFER") {
    return "PER_VEHICLE";
  }

  if (category === "TRANSFERMAN") {
    return "PER_SERVICE";
  }

  if (category === "FERRY") {
    return "PER_PERSON";
  }

  return "GROUP_TOTAL";
}

function createEmptyHotelRow():
  HotelRow {
  return {
    hotelName: "",
    destination: "",
    nights: 1,
    singlePerPerson: 0,
    doubleTwinPerPerson: 0,
    triplePerPerson: 0,
    stayType: "CORE",

    supplierId: "",
    supplierName: "",
    supplierPreferred: false,
    supplierServiceId: "",
    supplierRateId: "",
    supplierRateName: "",
    supplierRateCurrency: "",
    supplierRateValidFrom: "",
    supplierRateValidTo: "",
    supplierRateValidity: undefined,
    supplierRateRequiresReconfirmation: false,
    supplierMealBasis: null,
    supplierCityTaxIncluded: null,
    supplierCityTaxAmount: null,
    supplierPorterageIncluded: null,
    supplierBeveragePackageIncluded: null,
    supplierBeveragePackageDescription: null,
  };
}

function createEmptyFixedCostRow():
  FixedCostRow {
  return {
    label: "",
    category: "ENTRANCE",
    quantity: 1,
    unitCost: 0,
  };
}

function createEmptyOperationalCostRow():
  OperationalCostRow {
  return {
    label: "Bus / Coach",

    category: "BUS",

    scope: "CORE",

    costMode: "TOTAL",

    pricingBasis: "GROUP_TOTAL",

    totalContractCost: 0,

    dailyRate: 0,
    numberOfDays: 1,

    hotelPerNight: 0,
    hotelNights: 0,
    accommodationCoveredElsewhere: false,

    airfareTransport: 0,

    mealsPerDay: 0,
    mealDays: 0,

    otherExpenses: 0,
  };
}

/**
 * Tour Manager / Driver hotel accommodation comes exclusively from the hotel
 * stay snapshots already selected in this quotation (never from an extra
 * editable Hotel/Night field). It is a single-person, single-room expense.
 *
 * We retain the legacy numeric properties as calculated carriers so all
 * existing totals, quote saving, and PDF expense audits continue to reconcile.
 * They represent the weighted average nightly rate and total nights.
 */
function withStaffHotelAccommodation(
  row: OperationalCostRow,
  hotelRows: HotelRow[],
): OperationalCostRow {
  if (row.category !== "TOUR_MANAGER" && row.category !== "DRIVER") return row;

  const applicable = hotelRows.filter((hotel) => hotel.stayType === row.scope);
  const nights = applicable.reduce((sum, hotel) => sum + Math.max(0, toNumber(hotel.nights)), 0);
  const accommodationTotal = row.accommodationCoveredElsewhere ? 0 : applicable.reduce((sum, hotel) => {
    const count = Math.max(0, toNumber(hotel.nights));
    const nightly = Math.max(0, toNumber(hotel.singlePerPerson));
    // Do not invent a Single rate if the hotel lacks it.
    return sum + (nightly > 0 ? nightly * count + optionalHotelExtrasPerPerson(hotel, 1) : 0);
  }, 0);

  return {
    ...row,
    hotelPerNight: nights > 0 ? accommodationTotal / nights : 0,
    hotelNights: nights,
  };
}

function createEmptyPaxPricingRow(
  paxCount = 0
): PaxPricingRow {
  return {
    paxCount,

    calculatedSinglePrice: 0,
    calculatedDoubleTwinPrice: 0,
    calculatedTriplePrice: 0,

    manualSinglePrice: 0,
    manualDoubleTwinPrice: 0,
    manualTriplePrice: 0,
  };
}

function fixedCostRowTotal(
  row: FixedCostRow
) {
  return (
    toNumber(row.quantity) *
    toNumber(row.unitCost)
  );
}

function operationalServiceAmount(
  row: OperationalCostRow
) {
  if (
    row.costMode === "TOTAL"
  ) {
    return Math.max(
      toNumber(
        row.totalContractCost
      ),
      0
    );
  }

  return (
    Math.max(
      toNumber(
        row.dailyRate
      ),
      0
    ) *
    Math.max(
      toNumber(
        row.numberOfDays
      ),
      0
    )
  );
}

function operationalStaffExpenses(
  row: OperationalCostRow
) {
  const hotel =
    Math.max(
      toNumber(
        row.hotelPerNight
      ),
      0
    ) *
    Math.max(
      toNumber(
        row.hotelNights
      ),
      0
    );

  const airfareTransport =
    Math.max(
      toNumber(
        row.airfareTransport
      ),
      0
    );

  const meals =
    Math.max(
      toNumber(
        row.mealsPerDay
      ),
      0
    ) *
    Math.max(
      toNumber(
        row.mealDays
      ),
      0
    );

  const otherExpenses =
    Math.max(
      toNumber(
        row.otherExpenses
      ),
      0
    );

  return (
    hotel +
    airfareTransport +
    meals +
    otherExpenses
  );
}

function operationalQuotedAmount(
  row: OperationalCostRow
) {
  return (
    operationalServiceAmount(
      row
    ) +
    operationalStaffExpenses(
      row
    )
  );
}

function operationalCoreActualTotal(
  row: OperationalCostRow,
  payingPassengers: number,
  freePassengers: number
) {
  if (
    row.scope !== "CORE"
  ) {
    return 0;
  }

  const serviceAmount =
    operationalServiceAmount(
      row
    );

  const staffExpenses =
    operationalStaffExpenses(
      row
    );

  const totalTravelers =
    Math.max(
      payingPassengers,
      0
    ) +
    Math.max(
      freePassengers,
      0
    );

  /*
   * PER_PERSON means the supplier charges
   * each actual traveler.
   *
   * Example:
   * Ferry €45 × 33 travelers.
   *
   * Staff expenses are group expenses and
   * are therefore added once.
   */
  if (
    row.pricingBasis ===
    "PER_PERSON"
  ) {
    return (
      serviceAmount *
        totalTravelers +
      staffExpenses
    );
  }

  /*
   * GROUP_TOTAL / PER_SERVICE / PER_VEHICLE
   * are treated as the entered group/service amount.
   *
   * For CORE services the supplier's actual group cost
   * is recovered from paying pilgrims.
   */
  return (
    serviceAmount +
    staffExpenses
  );
}

function operationalDisplayTotal(
  row: OperationalCostRow,
  payingPassengers: number,
  freePassengers: number
) {
  if (
    row.scope === "CORE"
  ) {
    return operationalCoreActualTotal(
      row,
      payingPassengers,
      freePassengers
    );
  }

  /*
   * PRE / POST services are optional standalone rates.
   * Do not multiply them by the core group's passenger count.
   */
  return operationalQuotedAmount(
    row
  );
}

function calculateRatioFreePlaces(
  payingPassengers: number,
  setup: ComplimentarySetup
) {
  if (
    !setup.useFreePlaceRule ||
    setup.freePlaceRatio <= 0
  ) {
    return 0;
  }

  return Math.floor(
    Math.max(
      payingPassengers,
      0
    ) /
      Math.max(
        setup.freePlaceRatio,
        1
      )
  );
}

function calculateComplimentaryPassengers(
  payingPassengers: number,
  setup: ComplimentaryConfig
) {
  const ratioFree =
    calculateRatioFreePlaces(
      payingPassengers,
      setup
    );

  const priestFree =
    setup.priestComplimentary
      ? Math.max(
          Math.floor(
            setup.priestCount
          ),
          0
        )
      : 0;

  const leaderFree =
    setup.groupLeaderComplimentary
      ? Math.max(
          Math.floor(
            setup.groupLeaderCount
          ),
          0
        )
      : 0;

  const priestUsingPool =
    setup.priestComplimentary &&
    setup.priestComplimentaryBasis ===
      "USES_FREE_PLACE"
      ? priestFree
      : 0;

  const leaderUsingPool =
    setup.groupLeaderComplimentary &&
    setup.groupLeaderComplimentaryBasis ===
      "USES_FREE_PLACE"
      ? leaderFree
      : 0;

  const namedUsingPool =
    priestUsingPool +
    leaderUsingPool;

  const priestAdditional =
    setup.priestComplimentary &&
    setup.priestComplimentaryBasis ===
      "ADDITIONAL"
      ? priestFree
      : 0;

  const leaderAdditional =
    setup.groupLeaderComplimentary &&
    setup.groupLeaderComplimentaryBasis ===
      "ADDITIONAL"
      ? leaderFree
      : 0;

  const namedAdditional =
    priestAdditional +
    leaderAdditional;

  const poolOverflow =
    Math.max(
      namedUsingPool -
        ratioFree,
      0
    );

  const additionalFree =
    Math.max(
      Math.floor(
        setup.additionalFreePassengers
      ),
      0
    );

  const totalComplimentary =
    setup.complimentaryMode === "MANUAL"
      ? Math.max(0, Math.floor(Number(setup.manualComplimentaryPassengers) || 0))
      : ratioFree + poolOverflow + namedAdditional + additionalFree;

  return {
    ratioFree: setup.complimentaryMode === "MANUAL" ? 0 : ratioFree,

    priestFree,

    leaderFree,

    namedUsingPool,

    namedAdditional,

    poolOverflow,

    additionalFree,

    totalComplimentary,
  };
}

function calculateGroupLeaderAllowance(
  payingPassengers: number,
  setup: ComplimentarySetup
) {
  if (
    !setup.groupLeaderAllowanceEnabled
  ) {
    return 0;
  }

  return (
    Math.max(
      payingPassengers,
      0
    ) *
    Math.max(
      setup.groupLeaderAllowancePerPayingPax,
      0
    )
  );
}

/** Optional supplier extras, per traveler for the specified room occupancy.
 * Room-based charges are divided among the room occupants. Unknown units
 * are deliberately not estimated; they require supplier confirmation.
 * Base hotel rates already include the selected meal basis and city tax.
 */
function optionalHotelExtrasPerPerson(hotel: HotelRow, occupancy: 1 | 2 | 3): number {
  if (!hotel.supplierRateId) return 0;
  const nights = Math.max(0, toNumber(hotel.nights));
  const amount = (value?: number | null) => Math.max(0, toNumber(value));
  const units = (value?: number) => Math.max(0, Math.floor(toNumber(value)));
  const perPerson = (price: number, unit: string | null | undefined, count: number): number => {
    switch ((unit || "").toUpperCase()) {
      case "PER_PERSON": case "PER_PERSON_PER_STAY": return price;
      case "PER_ROOM": case "PER_ROOM_PER_STAY": return price / occupancy;
      case "PER_PERSON_PER_NIGHT": return price * count;
      case "PER_ROOM_PER_NIGHT": return price * count / occupancy;
      case "PER_MEAL": case "PER_PERSON_PER_MEAL": return price * count;
      case "PER_ROOM_PER_MEAL": return price * count / occupancy;
      default: return 0;
    }
  };
  let total = 0;
  const hb = /^(HB|HALF[ _-]?BOARD)$/i.test(hotel.supplierSelectedMealBasis || hotel.supplierMealBasis || "");
  if (!hb && hotel.supplierDinnerIncluded !== true && hotel.supplierDinnerSelected) {
    total += perPerson(amount(hotel.supplierDinnerAmount), hotel.supplierDinnerUnit, units(hotel.supplierDinnerMeals));
  }
  if (hotel.supplierPorterageAvailable !== false && hotel.supplierPorterageIncluded !== true && hotel.supplierPorterageSelected) {
    total += perPerson(amount(hotel.supplierPorterageAmount), hotel.supplierPorterageUnit, nights);
  }
  if (hotel.supplierBeveragePackageIncluded !== true && hotel.supplierBeverageSelected) {
    total += perPerson(amount(hotel.supplierBeveragePackageAmount), hotel.supplierBeveragePackageUnit, units(hotel.supplierBeverageMeals));
  }
  return total;
}

function calculateSellingPricesForPax(
  args: {
    paxCount: number;

    hotels: HotelRow[];

    fixedCostRows: FixedCostRow[];

    operationalCostRows:
      OperationalCostRow[];

    pricing: PricingControls;

    complimentarySetup:
      ComplimentaryConfig;
  }
) {
  const payingPassengers =
    Math.max(
      Math.floor(
        toNumber(
          args.paxCount
        )
      ),
      1
    );

  const complimentary =
    calculateComplimentaryPassengers(
      payingPassengers,
      args.complimentarySetup
    );

  const freePassengers =
    complimentary.totalComplimentary;

  const coreHotels =
    args.hotels.filter(
      (hotel) =>
        hotel.stayType === "CORE"
    );

  const hotelSinglePerPerson =
    coreHotels.reduce(
      (sum, row) =>
        sum +
        (toNumber(
          row.singlePerPerson
        ) *
          toNumber(
            row.nights
          ) + optionalHotelExtrasPerPerson(row, 1)),
      0
    );

  const hotelDoubleTwinPerPerson =
    coreHotels.reduce(
      (sum, row) =>
        sum +
        (toNumber(
          row.doubleTwinPerPerson
        ) *
          toNumber(
            row.nights
          ) + optionalHotelExtrasPerPerson(row, 2)),
      0
    );

  const hotelTriplePerPerson =
    coreHotels.reduce(
      (sum, row) =>
        sum +
        (toNumber(
          row.triplePerPerson
        ) *
          toNumber(
            row.nights
          ) + optionalHotelExtrasPerPerson(row, 3)),
      0
    );

  const fixedCostPerPerson =
    args.fixedCostRows.reduce(
      (sum, row) =>
        sum +
        fixedCostRowTotal(
          row
        ),
      0
    );

  const operationalTotal =
    args.operationalCostRows
      .filter(
        (row) =>
          row.scope === "CORE"
      )
      .reduce(
        (sum, row) =>
          sum +
          operationalCoreActualTotal(
            row,
            payingPassengers,
            freePassengers
          ),
        0
      );

  const groupLeaderAllowanceTotal =
    calculateGroupLeaderAllowance(
      payingPassengers,
      args.complimentarySetup
    );

  const compExpenses = calculateComplimentaryExpenses({
    payingPassengers, complimentaryPassengers: freePassengers,
    priestPassengers: args.complimentarySetup.priestComplimentary ? args.complimentarySetup.priestCount : 0,
    groupLeaderPassengers: args.complimentarySetup.groupLeaderComplimentary ? args.complimentarySetup.groupLeaderCount : 0,
    hotelSinglePerPerson, hotelDoubleTwinPerPerson, hotelTriplePerPerson,
    otherPerPersonCost: fixedCostPerPerson,
    settings: args.complimentarySetup,
  });

  const result =
    calculateNetGroupPricing({
      payingPassengers,

      freePassengers,

      hotelSinglePerPayingPax:
        hotelSinglePerPerson + singleExtra(args.operationalCostRows),

      hotelDoubleTwinPerPayingPax:
        hotelDoubleTwinPerPerson,

      hotelTriplePerPayingPax:
        hotelTriplePerPerson,

      otherPerPersonCost:
        fixedCostPerPerson,

      groupOperationalCost:
        operationalTotal +
        groupLeaderAllowanceTotal,
      freeVariableCostOverride: compExpenses.totalExpense,

      epochMarkupPercent:
        args.pricing.markupMode ===
        "PERCENTAGE"
          ? Math.max(
              args.pricing
                .epochMarkupPercent,
              0
            )
          : 0,
    });

  const fixedMarkupPerPerson =
    args.pricing.markupMode ===
    "FIXED_PER_PERSON"
      ? Math.max(
          args.pricing
            .epochMarkupPerPerson,
          0
        )
      : 0;

  return {
    singleSellingPrice:
      result.calculatedNetRate
        .single +
      fixedMarkupPerPerson,

    doubleTwinSellingPrice:
      result.calculatedNetRate
        .doubleTwin +
      fixedMarkupPerPerson,

    tripleSellingPrice:
      result.calculatedNetRate
        .triple +
      fixedMarkupPerPerson,

    freePassengers,

    groupLeaderAllowanceTotal,

    fixedMarkupPerPerson,
  };
}

function getActivePrice(
  pricingMode: PricingMode,
  calculatedPrice: number,
  manualPrice: number
) {
  if (
    pricingMode === "MANUAL" &&
    manualPrice > 0
  ) {
    return manualPrice;
  }

  return calculatedPrice;
}

function legacyStaffTotal(
  row: LegacyStaffCostRow
) {
  const service =
    toNumber(row.dailyRate) *
    toNumber(row.days);

  const hotel =
    toNumber(
      row.hotelSinglePerNight
    ) *
    toNumber(row.nights);

  const meals =
    toNumber(row.mealsPerDay) *
    toNumber(row.mealDays);

  const extras =
    toNumber(row.extras);

  return (
    service +
    hotel +
    meals +
    extras
  );
}

function legacyDriverTotal(
  row: LegacyDriverCostRow
) {
  const hotel =
    toNumber(
      row.hotelSinglePerNight
    ) *
    toNumber(row.nights);

  const meals =
    toNumber(row.mealsPerDay) *
    toNumber(row.mealDays);

  const extras =
    toNumber(row.extras);

  return (
    hotel +
    meals +
    extras
  );
}

function normalizeSavedOperationalRow(
  row: SavedOperationalCostRow
): OperationalCostRow {
  const category =
    normalizeOperationalCategory(
      row.category
    );

  const hasNewCostMode =
    row.costMode === "TOTAL" ||
    row.costMode === "DAILY";

  /*
   * Old quotations only had dailyRate / numberOfDays.
   * Preserve those calculations by treating them as DAILY.
   */
  const costMode =
    hasNewCostMode
      ? normalizeOperationalCostMode(
          row.costMode
        )
      : "DAILY";

  return {
    dmc: dmcRate.safeParse(row.dmc).data,
    supplierOperationalRate: readOperationalRateSource(row.supplierOperationalRate),
    label:
      typeof row.label ===
      "string"
        ? row.label
        : "",

    category,

    scope:
      normalizeOperationalScope(
        row.scope
      ),

    costMode,

    pricingBasis:
      normalizeOperationalPricingBasis(
        row.pricingBasis,
        category
      ),

    totalContractCost:
      toNumber(
        row.totalContractCost
      ),

    dailyRate:
      toNumber(
        row.dailyRate
      ),

    numberOfDays:
      toNumber(
        row.numberOfDays
      ) || 1,

    hotelPerNight:
      toNumber(
        row.hotelPerNight
      ),

    hotelNights:
      toNumber(
        row.hotelNights
      ),
    accommodationCoveredElsewhere: row.accommodationCoveredElsewhere === true,

    airfareTransport:
      toNumber(
        row.airfareTransport
      ),

    mealsPerDay:
      toNumber(
        row.mealsPerDay
      ),

    mealDays:
      toNumber(
        row.mealDays
      ),

    otherExpenses:
      toNumber(
        row.otherExpenses
      ),
  };
}

export default function QuoteCreateForm({
  tours,
  agents,
  initialData,
  mode = "create",
  initialTourId,
  guided=false,
  sourceRequest,
}: Props) {
  const router =
    useRouter();
  const [preparedHotelBasis, setPreparedHotelBasis] = useState("");
  const previousPreparationNote = useRef("");
  const previousClientTitle = useRef("");
  const briefItineraryRequest = useRef<AbortController | null>(null);
  const [briefItineraryLoading, setBriefItineraryLoading] = useState(false);
  const priorTermsDraft = useRef({includes: "", excludes: ""});
  const priorServiceDraft = useRef<{ fixed: FixedCostRow[]; operational: OperationalCostRow[] }>({ fixed: [], operational: [] });
  const initialTour = tours.find(tour => tour.id === initialTourId);
  const requestingAgent = agents.find(agent => agent.id === sourceRequest?.agentId);
  const [initialSuggestedDates] = useState(() => !sourceRequest && initialTour ? suggestedItineraryQuoteDates(initialTour) : null);
  const suggestedQuoteDates = useRef(initialSuggestedDates);

  const [
    purpose,
    setPurpose,
  ] =
    useState<QuotePurpose>(
      "CUSTOM_REQUEST"
    );

  const [
    tourId,
    setTourId,
  ] =
    useState(initialTourId ?? "");

  const [
    departureDateId,
    setDepartureDateId,
  ] =
    useState("");

  const [
    agentId,
    setAgentId,
  ] =
    useState(sourceRequest?.agentId ?? "");

  const [
    agentCompany,
    setAgentCompany,
  ] =
    useState(requestingAgent?.billingCompanyName || requestingAgent?.travelAgency || "");

  const [
    title,
    setTitle,
  ] =
    useState(sourceRequest?.title ?? "");

  const [
    recipientName,
    setRecipientName,
  ] =
    useState(requestingAgent?.billingContactName || requestingAgent?.fullName || "");

  const [
    recipientEmail,
    setRecipientEmail,
  ] =
    useState(requestingAgent?.billingEmail || requestingAgent?.email || "");

  const [
    internalNotes,
    setInternalNotes,
  ] =
    useState(() => sourceRequest ? [
      `Quote Request ${sourceRequest.reference}`,
      ...sourceRequest.details.map(({ label, value }) => `${label}: ${value}`),
    ].join("\n") : "");

  const [
    termsAndNotes,
    setTermsAndNotes,
  ] =
    useState("");

  const [currency] =
    useState("EUR");

  const [
    loading,
    setLoading,
  ] =
    useState(false);

  const [
    templateId,
    setTemplateId,
  ] =
    useState<
      string | null
    >(null);

  const [
    seasonalRate,
    setSeasonalRate,
  ] =
    useState<
      SeasonalRateReference | null
    >(null);

  const [
    seasonalRateMessage,
    setSeasonalRateMessage,
  ] =
    useState(
      "Select a tour and requested dates to load the seasonal reference rate."
    );

  const [
    clientDocumentTitle,
    setClientDocumentTitle,
  ] =
    useState(sourceRequest?.title ?? "");

  const [
    briefItinerary,
    setBriefItinerary,
  ] =
    useState("");

  const [
    briefItineraryTouched,
    setBriefItineraryTouched,
  ] =
    useState(false);

  const [
    clientIncludes,
    setClientIncludes,
  ] =
    useState("");

  const [
    clientExcludes,
    setClientExcludes,
  ] =
    useState("");

  const [
    paymentPolicy,
    setPaymentPolicy,
  ] =
    useState("");

  const [
    cancellationPolicy,
    setCancellationPolicy,
  ] =
    useState("");

  const [
    clientOfferNotes,
    setClientOfferNotes,
  ] =
    useState("");

  const [
    validUntil,
    setValidUntil,
  ] =
    useState("");

  const [
    availabilityNotes,
    setAvailabilityNotes,
  ] =
    useState("");

  const [
    nextStepNotes,
    setNextStepNotes,
  ] =
    useState("");

  const [
    pricingMode,
    setPricingMode,
  ] =
    useState<PricingMode>(
      "CALCULATED"
    );

  const [
    group,
    setGroup,
  ] =
    useState<GroupSetup>({
      totalPassengers: sourceRequest ? sourceRequest.payingPilgrims ?? 0 : 20,

      freePassengers: sourceRequest ? sourceRequest.complimentaryPlaces : 2,

      startDate: sourceRequest?.startDate ?? initialSuggestedDates?.startDate ?? "",

      endDate: sourceRequest?.endDate ?? initialSuggestedDates?.endDate ?? "",
    });

  const [
    complimentarySetup,
    setComplimentarySetup,
  ] =
    useState<ComplimentaryConfig>(
      sourceRequest ? {
        ...DEFAULT_COMPLIMENTARY_SETUP,
        complimentaryMode: "MANUAL",
        manualComplimentaryPassengers: sourceRequest.complimentaryPlaces,
      } : DEFAULT_COMPLIMENTARY_SETUP
    );

  const [
    pricing,
    setPricing,
  ] =
    useState<PricingControls>(
      DEFAULT_PRICING
    );

  const [
    paxPricingRows,
    setPaxPricingRows,
  ] =
    useState<PaxPricingRow[]>([
      createEmptyPaxPricingRow(
        20
      ),
      createEmptyPaxPricingRow(
        25
      ),
      createEmptyPaxPricingRow(
        30
      ),
      createEmptyPaxPricingRow(
        35
      ),
      createEmptyPaxPricingRow(
        40
      ),
    ]);

  const [
    hotels,
    setHotels,
  ] =
    useState<HotelRow[]>([
      createEmptyHotelRow(),
    ]);

  const [
    fixedCostRows,
    setFixedCostRows,
  ] =
    useState<FixedCostRow[]>([
      createEmptyFixedCostRow(),
    ]);

  const [
    operationalCostRows,
    setOperationalCostRows,
  ] =
    useState<
      OperationalCostRow[]
    >([
      createEmptyOperationalCostRow(),
    ]);

  // A single derived collection powers screen totals, pricing tiers and PDF snapshots.
  // Original state remains editable; supplier CRM and financial modules are unchanged.
  const pricedOperationalCostRows = useMemo(
    () => operationalCostRows.map((row) => withStaffHotelAccommodation(row, hotels)),
    [operationalCostRows, hotels],
  );

  const payingPassengers =
    Math.max(
      Math.floor(
        toNumber(
          group.totalPassengers
        )
      ),
      1
    );

  const complimentarySummary =
    useMemo(
      () =>
        calculateComplimentaryPassengers(
          payingPassengers,
          complimentarySetup
        ),
      [
        payingPassengers,
        complimentarySetup,
      ]
    );

  const totalComplimentaryPassengers =
    complimentarySummary
      .totalComplimentary;

  useEffect(() => {
    setGroup(
      (prev: GroupSetup) => {
        if (
          prev.freePassengers ===
          totalComplimentaryPassengers
        ) {
          return prev;
        }

        return {
          ...prev,

          freePassengers:
            totalComplimentaryPassengers,
        };
      }
    );
  }, [
    totalComplimentaryPassengers,
  ]);

  useEffect(() => {
    setDepartureDateId("");

    if (
      !tourId ||
      !group.startDate
    ) {
      setSeasonalRate(null);

      setSeasonalRateMessage(
        "Select a tour and requested dates to load the seasonal reference rate."
      );

      return;
    }

    const controller = new AbortController();
    setSeasonalRate(null);
    setSeasonalRateMessage("Checking the requested season…");
    const run =
      async () => {
        try {
          const params =
            new URLSearchParams({
              startDate:
                group.startDate,
            });

          if (
            group.endDate
          ) {
            params.set(
              "endDate",
              group.endDate
            );
          }

          const res =
            await fetch(
              `/api/admin/tours/${encodeURIComponent(tourId)}/seasonal-rate?${params.toString()}`, {signal:controller.signal}
            );

          const data =
            (await res.json()) as {
              ok?: boolean;
              error?: string;

              rate?:
                | SeasonalRateReference
                | null;
            };

          if (
            !res.ok ||
            !data.ok
          ) {
            throw new Error(
              data.error ||
                "Failed to load seasonal rate."
            );
          }

          if (controller.signal.aborted) return;
          if (!data.rate) {
            setSeasonalRate(
              null
            );

            setSeasonalRateMessage(
              "No seasonal rate covers the full requested date range. Enter or update the tour seasonal rate before finalizing the quote."
            );

            return;
          }

          setSeasonalRate(
            data.rate
          );

          setSeasonalRateMessage(
            "Seasonal reference rate loaded from the selected tour."
          );
        } catch (
          error
        ) {
          if (controller.signal.aborted) return;
          console.error(
            "Failed to load seasonal reference rate",
            error
          );

          setSeasonalRate(
            null
          );

          setSeasonalRateMessage(
            "Unable to load the seasonal reference rate."
          );
        }
      };

    void run();
    return () => controller.abort();
  }, [
    tourId,
    group.startDate,
    group.endDate,
  ]);

  function handleAgentChange(
    nextAgentId: string
  ) {
    setAgentId(nextAgentId);

    if (!nextAgentId) {
      setRecipientName("");
      setRecipientEmail("");
      setAgentCompany("");
      return;
    }

    const agent =
      agents.find(
        (item) =>
          item.id === nextAgentId
      );

    if (!agent) {
      return;
    }

    setRecipientName(
      agent.billingContactName ||
        agent.fullName ||
        ""
    );

    setRecipientEmail(
      agent.billingEmail ||
        agent.email ||
        ""
    );

    setAgentCompany(
      agent.billingCompanyName ||
        agent.travelAgency ||
        ""
    );
  }

  useEffect(() => {
    if (!tourId) {
      if (!briefItineraryTouched) {
        setBriefItinerary("");
      }
      return;
    }

    if (briefItineraryTouched) {
      return;
    }

    const selectedTour =
      tours.find(
        (tour) =>
          tour.id === tourId
      );

    if (!selectedTour) {
      return;
    }

    setBriefItinerary(labeledQuoteBriefItinerary(selectedTour).briefItinerary);
  }, [
    tourId,
    tours,
    briefItineraryTouched,
  ]);

  useEffect(() => () => briefItineraryRequest.current?.abort(), [tourId]);

  useEffect(() => {
    if (!initialData) {
      return;
    }

    setTitle(
      initialData.title || sourceRequest?.title || ""
    );

    setRecipientName(
      initialData.recipientName || requestingAgent?.billingContactName || requestingAgent?.fullName || ""
    );

    setRecipientEmail(
      initialData.recipientEmail || requestingAgent?.billingEmail || requestingAgent?.email || ""
    );

    setInternalNotes(
      initialData.internalNotes ||
        ""
    );

    setTermsAndNotes(
      initialData.termsAndNotes ||
        ""
    );

    setTourId(
      initialData.tourId ||
        ""
    );

    setDepartureDateId(
      initialData.departureDateId ||
        ""
    );

    setTemplateId(
      initialData.templateId ||
        null
    );

    if (
      initialData.purpose ===
        "CUSTOM_REQUEST" ||
      initialData.purpose ===
        "TOUR_SETUP"
    ) {
      setPurpose(
        initialData.purpose
      );
    }

    setClientDocumentTitle(
      initialData.clientDocumentTitle || sourceRequest?.title || ""
    );

    setClientIncludes(
      initialData.clientIncludes ||
        ""
    );

    setClientExcludes(
      initialData.clientExcludes ||
        ""
    );

    setPaymentPolicy(
      initialData.paymentPolicy ||
        ""
    );

    setCancellationPolicy(
      initialData.cancellationPolicy ||
        ""
    );

    setClientOfferNotes(
      initialData.clientOfferNotes ||
        ""
    );

    setValidUntil(
      initialData.validUntil
        ? new Date(
            initialData.validUntil
          )
            .toISOString()
            .split("T")[0]
        : ""
    );

    setAvailabilityNotes(
      initialData.availabilityNotes ||
        ""
    );

    setNextStepNotes(
      initialData.nextStepNotes ||
        ""
    );

    const matchedAgent = sourceRequest ? requestingAgent :
      agents.find(
        (agent) =>
          agent.id ===
            (initialData.agentId ||
              "")
      ) ??
      agents.find(
        (agent) =>
          agent.billingEmail ===
            (initialData.recipientEmail ||
              "") ||
          agent.email ===
            (initialData.recipientEmail ||
              "") ||
          agent.billingContactName ===
            (initialData.recipientName ||
              "") ||
          agent.fullName ===
            (initialData.recipientName ||
              "")
      );

    if (matchedAgent) {
      setAgentId(
        matchedAgent.id
      );

      setAgentCompany(
        initialData.agentName ||
          matchedAgent.billingCompanyName ||
          matchedAgent.travelAgency ||
          ""
      );
    }

    const summary =
      initialData.quoteBuilderSummary &&
      typeof initialData.quoteBuilderSummary ===
        "object"
        ? (initialData.quoteBuilderSummary as QuoteBuilderSummary)
        : null;

    const savedBriefItinerary =
      typeof summary?.briefItinerary === "string"
        ? summary.briefItinerary
        : "";

    setBriefItinerary(
      savedBriefItinerary
    );

    setBriefItineraryTouched(
      Boolean(
        savedBriefItinerary.trim()
      )
    );

    const savedFreePassengers =
      typeof summary?.freePassengers ===
      "number"
        ? Math.max(
            Math.floor(
              summary.freePassengers
            ),
            0
          )
        : summary ? 0 : sourceRequest?.complimentaryPlaces ?? 0;

    const savedPayingPassengers =
      typeof summary?.payingPassengers ===
      "number"
        ? Math.max(
            Math.floor(
              summary.payingPassengers
            ),
            1
          )
        : typeof summary?.totalPassengers ===
            "number"
          ? Math.max(
              Math.floor(
                summary.totalPassengers
              ) -
                savedFreePassengers,
              1
            )
          : !summary && sourceRequest ? sourceRequest.payingPilgrims ?? 0 : 20;

    setGroup(
      (prev: GroupSetup) => ({
        ...prev,

        startDate:
          summary ? summary.startDate || "" : sourceRequest?.startDate ?? "",

        endDate:
          summary ? summary.endDate || "" : sourceRequest?.endDate ?? "",

        totalPassengers:
          savedPayingPassengers,

        freePassengers:
          savedFreePassengers,
      })
    );

    if (
      summary?.complimentarySetup
    ) {
      setComplimentarySetup({
        ...DEFAULT_COMPLIMENTARY_SETUP,
        ...summary.complimentarySetup,
        complimentaryMode:
          summary.complimentarySetup.complimentaryMode === "MANUAL"
            ? "MANUAL"
            : "AUTOMATIC",
        manualComplimentaryPassengers: Math.max(
          0,
          Math.floor(Number(summary.complimentarySetup.manualComplimentaryPassengers) || 0)
        ),

        freePlaceRatio:
          Math.max(
            toNumber(
              summary.complimentarySetup
                .freePlaceRatio
            ) || 10,
            1
          ),

        priestCount:
          Math.max(
            toNumber(
              summary.complimentarySetup
                .priestCount
            ) || 1,
            1
          ),

        priestComplimentaryBasis:
          summary.complimentarySetup
            .priestComplimentaryBasis ===
          "ADDITIONAL"
            ? "ADDITIONAL"
            : "USES_FREE_PLACE",

        groupLeaderCount:
          Math.max(
            toNumber(
              summary.complimentarySetup
                .groupLeaderCount
            ) || 1,
            1
          ),

        groupLeaderComplimentaryBasis:
          summary.complimentarySetup
            .groupLeaderComplimentaryBasis ===
          "ADDITIONAL"
            ? "ADDITIONAL"
            : "USES_FREE_PLACE",

        additionalFreePassengers:
          Math.max(
            toNumber(
              summary.complimentarySetup
                .additionalFreePassengers
            ),
            0
          ),

        groupLeaderAllowancePerPayingPax:
          Math.max(
            toNumber(
              summary.complimentarySetup
                .groupLeaderAllowancePerPayingPax
            ),
            0
          ),
      });
    } else if (
      savedFreePassengers > 0
    ) {
      setComplimentarySetup({
        ...DEFAULT_COMPLIMENTARY_SETUP,

        useFreePlaceRule: false,

        priestComplimentary: false,

        groupLeaderComplimentary: false,

        additionalFreePassengers:
          savedFreePassengers,
      });
    }

    setPricing({
      markupMode:
        summary?.markupMode ===
        "FIXED_PER_PERSON"
          ? "FIXED_PER_PERSON"
          : "PERCENTAGE",

      epochMarkupPercent:
        typeof summary?.epochMarkupPercent ===
        "number"
          ? Math.max(
              summary.epochMarkupPercent,
              0
            )
          : 0,

      epochMarkupPerPerson:
        typeof summary?.epochMarkupPerPerson ===
        "number"
          ? Math.max(
              summary.epochMarkupPerPerson,
              0
            )
          : 0,
    });

    if (
      summary?.pricingMode ===
        "CALCULATED" ||
      summary?.pricingMode ===
        "MANUAL"
    ) {
      setPricingMode(
        summary.pricingMode
      );
    }

    if (
      Array.isArray(
        summary?.paxPricingRows
      ) &&
      summary.paxPricingRows
        .length
    ) {
      setPaxPricingRows(
        summary.paxPricingRows.map(
          (row) => ({
            paxCount:
              toNumber(
                row.paxCount
              ),

            calculatedSinglePrice:
              toNumber(
                row.calculatedSinglePrice
              ),

            calculatedDoubleTwinPrice:
              toNumber(
                row.calculatedDoubleTwinPrice
              ),

            calculatedTriplePrice:
              toNumber(
                row.calculatedTriplePrice
              ),

            manualSinglePrice:
              toNumber(
                row.manualSinglePrice
              ),

            manualDoubleTwinPrice:
              toNumber(
                row.manualDoubleTwinPrice
              ),

            manualTriplePrice:
              toNumber(
                row.manualTriplePrice
              ),
          })
        )
      );
    }

    if (
      Array.isArray(
        summary?.hotels
      ) &&
      summary.hotels.length
    ) {
      setHotels(
        summary.hotels.map(
          (row) => ({
            hotelName:
              row.hotelName ||
              "",

            destination:
              row.destination ||
              "",

            stayCheckIn: row.stayCheckIn,
            stayCheckOut: row.stayCheckOut,

            nights:
              toNumber(
                row.nights
              ),

            singlePerPerson:
              toNumber(
                row.singlePerPerson
              ),

            doubleTwinPerPerson:
              toNumber(
                row.doubleTwinPerPerson
              ),

            triplePerPerson:
              toNumber(
                row.triplePerPerson
              ),

            stayType:
              row.stayType ||
              "CORE",

            supplierId:
              row.supplierId ||
              "",

            supplierName:
              row.supplierName ||
              "",

            supplierPreferred:
              Boolean(
                row.supplierPreferred
              ),

            supplierServiceId:
              row.supplierServiceId ||
              "",

            supplierRateId:
              row.supplierRateId ||
              "",

            supplierRateName:
              row.supplierRateName ||
              "",

            supplierRateCurrency:
              row.supplierRateCurrency ||
              "",
            supplierRateExchange: row.supplierRateExchange,

            supplierRateValidFrom:
              row.supplierRateValidFrom ||
              "",

            supplierRateValidTo:
              row.supplierRateValidTo ||
              "",

            supplierRateValidity:
              row.supplierRateValidity,

            supplierRateRequiresReconfirmation:
              Boolean(
                row.supplierRateRequiresReconfirmation
              ),
            supplierOfferWarnings: Array.isArray(row.supplierOfferWarnings)
              ? row.supplierOfferWarnings.filter((value: unknown): value is string => typeof value === "string") : [],

            supplierMealBasis:
              row.supplierMealBasis ??
              null,

            // Restore the frozen supplier rate fields alongside the group's
            // selected service quantities. Without these, a reopened quote
            // loses the hotel's priced Dinner offering (e.g. 2 x EUR 40)
            // even though its original costing snapshot still includes it.
            supplierSelectedMealBasis: row.supplierSelectedMealBasis ?? undefined,
            supplierDinnerChoices: quoteHotelDinnerChoices.safeParse(row.supplierDinnerChoices).data,
            supplierSelectedDinnerChoice: row.supplierSelectedDinnerChoice ?? undefined,
            supplierBaseSinglePerNight: row.supplierBaseSinglePerNight == null ? undefined : toNumber(row.supplierBaseSinglePerNight),
            supplierBaseDoubleTwinPerNight: row.supplierBaseDoubleTwinPerNight == null ? undefined : toNumber(row.supplierBaseDoubleTwinPerNight),
            supplierBaseTriplePerNight: row.supplierBaseTriplePerNight == null ? undefined : toNumber(row.supplierBaseTriplePerNight),
            supplierDinnerIncluded: row.supplierDinnerIncluded ?? null,
            supplierDinnerAmount: row.supplierDinnerAmount == null ? null : toNumber(row.supplierDinnerAmount),
            supplierDinnerUnit: row.supplierDinnerUnit ?? null,
            supplierCityTaxCurrency: row.supplierCityTaxCurrency ?? null,
            supplierCityTaxUnit: row.supplierCityTaxUnit ?? null,
            supplierCityTaxNeedsReview: row.supplierCityTaxNeedsReview === true,

            supplierCityTaxIncluded:
              row.supplierCityTaxIncluded ??
              null,

            supplierCityTaxAmount:
              row.supplierCityTaxAmount ===
                null ||
              row.supplierCityTaxAmount ===
                undefined
                ? null
                : toNumber(
                    row.supplierCityTaxAmount
                  ),

            supplierPorterageIncluded:
              row.supplierPorterageIncluded ??
              null,

            supplierBeveragePackageIncluded:
              row.supplierBeveragePackageIncluded ??
              null,

            supplierBeveragePackageDescription:
              row.supplierBeveragePackageDescription ??
              null,
            supplierPorterageAvailable: row.supplierPorterageAvailable ?? null,
            supplierPorterageAmount: row.supplierPorterageAmount ?? null,
            supplierPorterageUnit: row.supplierPorterageUnit ?? null,
            supplierBeveragePackageAmount: row.supplierBeveragePackageAmount ?? null,
            supplierBeveragePackageUnit: row.supplierBeveragePackageUnit ?? null,
            supplierDinnerSelected: Boolean(row.supplierDinnerSelected),
            supplierDinnerMeals: toNumber(row.supplierDinnerMeals),
            supplierPorterageSelected: Boolean(row.supplierPorterageSelected),
            supplierBeverageSelected: Boolean(row.supplierBeverageSelected),
            supplierBeverageMeals: toNumber(row.supplierBeverageMeals),
          })
        )
      );
    }

    if (
      Array.isArray(
        summary?.fixedCostRows
      ) &&
      summary.fixedCostRows
        .length
    ) {
      setFixedCostRows(
        summary.fixedCostRows.map(
          (row): FixedCostRow => ({
            label:
              row.label || "",

            category:
              normalizeFixedCostCategory(
                row.category
              ),

            quantity:
              toNumber(
                row.quantity
              ),

            unitCost:
              toNumber(
                row.unitCost
              ),
          })
        )
      );
    } else {
      const migratedFixedRows:
        FixedCostRow[] = [];

      if (
        Array.isArray(
          summary?.entranceRows
        )
      ) {
        migratedFixedRows.push(
          ...summary.entranceRows
            .filter(
              (row) =>
                row.siteName
            )
            .map(
              (
                row
              ): FixedCostRow => ({
                label:
                  row.siteName ||
                  "",

                category:
                  "ENTRANCE",

                quantity: 1,

                unitCost:
                  toNumber(
                    row.amountPerPerson
                  ),
              })
            )
        );
      }

      if (
        Array.isArray(
          summary?.tipRows
        )
      ) {
        migratedFixedRows.push(
          ...summary.tipRows
            .filter(
              (row) =>
                row.tipType
            )
            .map(
              (
                row
              ): FixedCostRow => ({
                label:
                  row.tipType ||
                  "",

                category:
                  "TIPS",

                quantity: 1,

                unitCost:
                  toNumber(
                    row.amountPerDayPerPerson
                  ) *
                  toNumber(
                    row.totalDays
                  ),
              })
            )
        );
      }

      if (
        Array.isArray(
          summary?.otherFixedRows
        )
      ) {
        migratedFixedRows.push(
          ...summary.otherFixedRows
            .filter(
              (row) =>
                row.label
            )
            .map(
              (
                row
              ): FixedCostRow => ({
                label:
                  row.label ||
                  "",

                category:
                  "OTHER",

                quantity:
                  toNumber(
                    row.quantity
                  ),

                unitCost:
                  toNumber(
                    row.amountPerUnit
                  ),
              })
            )
        );
      }

      if (
        migratedFixedRows.length
      ) {
        setFixedCostRows(
          migratedFixedRows
        );
      }
    }

    if (
      Array.isArray(
        summary?.operationalCostRows
      ) &&
      summary
        .operationalCostRows
        .length
    ) {
      setOperationalCostRows(
        summary.operationalCostRows.map(
          normalizeSavedOperationalRow
        )
      );
    } else {
      const migratedOperationalRows:
        OperationalCostRow[] =
        [];

      if (
        Array.isArray(
          summary?.variableCostRows
        )
      ) {
        migratedOperationalRows.push(
          ...summary.variableCostRows
            .filter(
              (row) =>
                row.label
            )
            .map(
              (row): OperationalCostRow => ({
                ...createEmptyOperationalCostRow(),

                label:
                  row.label ||
                  "",

                category:
                  "ADDITIONAL_SERVICE",

                scope:
                  "CORE",

                costMode:
                  "TOTAL",

                pricingBasis:
                  row.costBasis ===
                  "PER_PERSON"
                    ? "PER_PERSON"
                    : "GROUP_TOTAL",

                totalContractCost:
                  toNumber(
                    row.totalCost
                  ),
              })
            )
        );
      }

      if (
        Array.isArray(
          summary?.tourManagerRows
        )
      ) {
        migratedOperationalRows.push(
          ...summary.tourManagerRows
            .filter(
              (row) =>
                row.label ||
                legacyStaffTotal(
                  row
                ) > 0
            )
            .map(
              (row): OperationalCostRow => ({
                ...createEmptyOperationalCostRow(),

                label:
                  row.label ||
                  "Tour Manager",

                category:
                  "TOUR_MANAGER",

                scope:
                  "CORE",

                costMode:
                  "DAILY",

                pricingBasis:
                  "GROUP_TOTAL",

                dailyRate:
                  toNumber(
                    row.dailyRate
                  ),

                numberOfDays:
                  toNumber(
                    row.days
                  ) || 1,

                hotelPerNight:
                  toNumber(
                    row.hotelSinglePerNight
                  ),

                hotelNights:
                  toNumber(
                    row.nights
                  ),

                mealsPerDay:
                  toNumber(
                    row.mealsPerDay
                  ),

                mealDays:
                  toNumber(
                    row.mealDays
                  ),

                otherExpenses:
                  toNumber(
                    row.extras
                  ),
              })
            )
        );
      }

      if (
        Array.isArray(
          summary?.guideRows
        )
      ) {
        migratedOperationalRows.push(
          ...summary.guideRows
            .filter(
              (row) =>
                row.label ||
                legacyStaffTotal(
                  row
                ) > 0
            )
            .map(
              (row): OperationalCostRow => ({
                ...createEmptyOperationalCostRow(),

                label:
                  row.label ||
                  "Guide",

                category:
                  "TOUR_GUIDE",

                scope:
                  "CORE",

                costMode:
                  "DAILY",

                pricingBasis:
                  "GROUP_TOTAL",

                dailyRate:
                  toNumber(
                    row.dailyRate
                  ),

                numberOfDays:
                  toNumber(
                    row.days
                  ) || 1,

                hotelPerNight:
                  toNumber(
                    row.hotelSinglePerNight
                  ),

                hotelNights:
                  toNumber(
                    row.nights
                  ),

                mealsPerDay:
                  toNumber(
                    row.mealsPerDay
                  ),

                mealDays:
                  toNumber(
                    row.mealDays
                  ),

                otherExpenses:
                  toNumber(
                    row.extras
                  ),
              })
            )
        );
      }

      if (
        Array.isArray(
          summary?.driverRows
        )
      ) {
        migratedOperationalRows.push(
          ...summary.driverRows
            .filter(
              (row) =>
                row.label ||
                legacyDriverTotal(
                  row
                ) > 0
            )
            .map(
              (row): OperationalCostRow => ({
                ...createEmptyOperationalCostRow(),

                label:
                  row.label ||
                  "Driver",

                category:
                  "DRIVER",

                scope:
                  "CORE",

                costMode:
                  "TOTAL",

                pricingBasis:
                  "GROUP_TOTAL",

                totalContractCost:
                  0,

                hotelPerNight:
                  toNumber(
                    row.hotelSinglePerNight
                  ),

                hotelNights:
                  toNumber(
                    row.nights
                  ),

                mealsPerDay:
                  toNumber(
                    row.mealsPerDay
                  ),

                mealDays:
                  toNumber(
                    row.mealDays
                  ),

                otherExpenses:
                  toNumber(
                    row.extras
                  ),
              })
            )
        );
      }

      if (
        migratedOperationalRows.length
      ) {
        setOperationalCostRows(
          migratedOperationalRows
        );
      }
    }
  }, [
    initialData,
    agents,
    requestingAgent,
    sourceRequest,
  ]);

  const calculations =
    useMemo(() => {
      const currentPayingPassengers =
        Math.max(
          Math.floor(
            toNumber(
              group.totalPassengers
            )
          ),
          1
        );

      const complimentary =
        calculateComplimentaryPassengers(
          currentPayingPassengers,
          complimentarySetup
        );

      const freePassengers =
        complimentary
          .totalComplimentary;

      const currentTotalTravelers =
        currentPayingPassengers +
        freePassengers;

      const coreHotels =
        hotels.filter(
          (hotel) =>
            hotel.stayType ===
            "CORE"
        );

      const preHotels =
        hotels.filter(
          (hotel) =>
            hotel.stayType ===
            "PRE"
        );

      const postHotels =
        hotels.filter(
          (hotel) =>
            hotel.stayType ===
            "POST"
        );

      const fixedSinglePerPerson =
        coreHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.singlePerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 1)),
          0
        );

      const fixedDoubleTwinPerPerson =
        coreHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.doubleTwinPerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 2)),
          0
        );

      const fixedTriplePerPerson =
        coreHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.triplePerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 3)),
          0
        );

      /*
       * PRE / POST hotel rates remain standalone optional
       * per-person add-ons and do not enter the core rate.
       */
      const preStaySinglePerPerson =
        preHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.singlePerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 1)),
          0
        );

      const preStayDoubleTwinPerPerson =
        preHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.doubleTwinPerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 2)),
          0
        );

      const preStayTriplePerPerson =
        preHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.triplePerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 3)),
          0
        );

      const postStaySinglePerPerson =
        postHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.singlePerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 1)),
          0
        );

      const postStayDoubleTwinPerPerson =
        postHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.doubleTwinPerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 2)),
          0
        );

      const postStayTriplePerPerson =
        postHotels.reduce(
          (sum, hotel) =>
            sum +
            (toNumber(
              hotel.triplePerPerson
            ) *
              toNumber(
                hotel.nights
              ) + optionalHotelExtrasPerPerson(hotel, 3)),
          0
        );

      const fixedCostsSectionTotal =
        fixedCostRows.reduce(
          (sum, row) =>
            sum +
            fixedCostRowTotal(
              row
            ),
          0
        );

      const fixedCostPerPerson =
        fixedCostsSectionTotal;

      /*
       * CORE OPERATIONAL COSTS ONLY.
       *
       * PRE / POST operational services are not part
       * of the main tour rate.
       */
      const baseOperationalTotal =
        pricedOperationalCostRows
          .filter(
            (row) =>
              row.scope ===
              "CORE"
          )
          .reduce(
            (sum, row) =>
              sum +
              operationalCoreActualTotal(
                row,
                currentPayingPassengers,
                freePassengers
              ),
            0
          );

      const operationalCostsSectionTotal =
        baseOperationalTotal;

      const operationalPerPerson =
        currentPayingPassengers >
        0
          ? baseOperationalTotal /
            currentPayingPassengers
          : 0;

      const leaderAllowanceTotal =
        calculateGroupLeaderAllowance(
          currentPayingPassengers,
          complimentarySetup
        );

      const leaderAllowancePerPayingPassenger =
        currentPayingPassengers >
        0
          ? leaderAllowanceTotal /
            currentPayingPassengers
          : 0;

      /*
       * PRE / POST optional operational services.
       * These stay separate from core pricing.
       */
      const preOperationalRows =
        pricedOperationalCostRows.filter(
          (row) =>
            row.scope === "PRE"
        );

      const postOperationalRows =
        pricedOperationalCostRows.filter(
          (row) =>
            row.scope === "POST"
        );

      const preOperationalOptionalTotal =
        preOperationalRows.reduce(
          (sum, row) =>
            sum +
            operationalQuotedAmount(
              row
            ),
          0
        );

      const postOperationalOptionalTotal =
        postOperationalRows.reduce(
          (sum, row) =>
            sum +
            operationalQuotedAmount(
              row
            ),
          0
        );

      const doubleTwinNetCostBeforeFree =
        fixedDoubleTwinPerPerson +
        fixedCostPerPerson +
        operationalPerPerson +
        leaderAllowancePerPayingPassenger;

      /*
       * Complimentary traveler hotel + per-person services
       * are recovered from paying pilgrims.
       *
       * Current complimentary hotel basis remains
       * Double/Twin.
       */
      const compExpenses = calculateComplimentaryExpenses({
        payingPassengers: currentPayingPassengers,
        complimentaryPassengers: freePassengers,
        priestPassengers: complimentarySetup.priestComplimentary ? complimentarySetup.priestCount : 0,
        groupLeaderPassengers: complimentarySetup.groupLeaderComplimentary ? complimentarySetup.groupLeaderCount : 0,
        hotelSinglePerPerson: fixedSinglePerPerson,
        hotelDoubleTwinPerPerson: fixedDoubleTwinPerPerson,
        hotelTriplePerPerson: fixedTriplePerPerson,
        otherPerPersonCost: fixedCostPerPerson,
        settings: complimentarySetup,
      });

      const freeCostTotal = compExpenses.totalExpense;

      const freeCostPerPayingPassenger =
        currentPayingPassengers >
        0
          ? freeCostTotal /
            currentPayingPassengers
          : 0;

      const singleNetCost =
        fixedSinglePerPerson + singleExtra(pricedOperationalCostRows) +
        fixedCostPerPerson +
        operationalPerPerson +
        leaderAllowancePerPayingPassenger +
        freeCostPerPayingPassenger;

      const doubleTwinNetCost =
        fixedDoubleTwinPerPerson +
        fixedCostPerPerson +
        operationalPerPerson +
        leaderAllowancePerPayingPassenger +
        freeCostPerPayingPassenger;

      const tripleNetCost =
        fixedTriplePerPerson +
        fixedCostPerPerson +
        operationalPerPerson +
        leaderAllowancePerPayingPassenger +
        freeCostPerPayingPassenger;

      return {
        totalPassengers:
          currentTotalTravelers,

        totalTravelers:
          currentTotalTravelers,

        freePassengers,

        payingPassengers:
          currentPayingPassengers,

        calculatedRatioFreePlaces:
          complimentary.ratioFree,

        priestFreePlaces:
          complimentary.priestFree,

        groupLeaderFreePlaces:
          complimentary.leaderFree,

        additionalFreePlaces:
          complimentary.additionalFree,

        fixedSinglePerPerson,

        fixedDoubleTwinPerPerson,

        fixedTriplePerPerson,

        preStaySinglePerPerson,

        preStayDoubleTwinPerPerson,

        preStayTriplePerPerson,

        postStaySinglePerPerson,

        postStayDoubleTwinPerPerson,

        postStayTriplePerPerson,

        fixedCostsSectionTotal,

        fixedCostPerPerson,

        baseOperationalTotal,

        operationalCostsSectionTotal,

        operationalPerPerson,

        groupLeaderAllowanceTotal:
          leaderAllowanceTotal,

        leaderAllowancePerPayingPassenger,

        preOperationalOptionalTotal,

        postOperationalOptionalTotal,

        doubleTwinNetCostBeforeFree,

        freeCostTotal,

        freeCostPerPayingPassenger,

        complimentaryExpenseLines: compExpenses.lines,
        compCountMismatch: compExpenses.namedCountExceedsComps,
        unpricedCompAccommodations: [
          ...compExpenses.unpricedAccommodation,
          ...compExpenses.lines.flatMap(line => {
            if (line.travelers < 1 || line.accommodation === "NONE") return [];
            const field = line.accommodation === "SINGLE" ? "singlePerPerson" :
              line.accommodation === "TRIPLE" ? "triplePerPerson" : "doubleTwinPerPerson";
            return coreHotels.filter(hotel => toNumber(hotel[field]) <= 0)
              .map(hotel => `${line.category}: ${hotel.hotelName || hotel.destination || "Unspecified hotel"}`);
          }),
        ],

        singleNetCost,

        doubleTwinNetCost,

        tripleNetCost,
      };
    }, [
      group.totalPassengers,
      hotels,
      fixedCostRows,
      pricedOperationalCostRows,
      complimentarySetup,
    ]);

  useEffect(() => {
    const newRows =
      paxPricingRows.map(
        (row) => {
          if (
            !row.paxCount
          ) {
            return row;
          }

          const rowCalc =
            calculateSellingPricesForPax({
              paxCount:
                row.paxCount,

              hotels,

              fixedCostRows,

              operationalCostRows: pricedOperationalCostRows,

              pricing,

              complimentarySetup,
            });

          return {
            ...row,

            calculatedSinglePrice:
              Math.round(
                rowCalc.singleSellingPrice
              ),

            calculatedDoubleTwinPrice:
              Math.round(
                rowCalc.doubleTwinSellingPrice
              ),

            calculatedTriplePrice:
              Math.round(
                rowCalc.tripleSellingPrice
              ),
          };
        }
      );

    const hasChanged =
      newRows.some(
        (
          row,
          index
        ) => {
          const current =
            paxPricingRows[
              index
            ];

          return (
            current?.calculatedSinglePrice !==
              row.calculatedSinglePrice ||
            current?.calculatedDoubleTwinPrice !==
              row.calculatedDoubleTwinPrice ||
            current?.calculatedTriplePrice !==
              row.calculatedTriplePrice
          );
        }
      );

    if (hasChanged) {
      setPaxPricingRows(
        newRows
      );
    }
  }, [
    paxPricingRows,
    hotels,
    fixedCostRows,
    pricedOperationalCostRows,
    pricing,
    complimentarySetup,
  ]);

  // The group may use a non-preset size (e.g. 22 paying pilgrims).
  // Never fall back to the 20-pax tier for an unrelated group size.
  const selectedPaxPricingRow = paxPricingRows.find(
    row => row.paxCount === calculations.payingPassengers
  ) ?? null;

  const exactGroupPrices = useMemo(() => calculateSellingPricesForPax({
    paxCount: calculations.payingPassengers,
    hotels,
    fixedCostRows,
    operationalCostRows: pricedOperationalCostRows,
    pricing,
    complimentarySetup,
  }), [calculations.payingPassengers, hotels, fixedCostRows, pricedOperationalCostRows, pricing, complimentarySetup]);

  const activeSinglePrice = getActivePrice(
    pricingMode,
    Math.round(exactGroupPrices.singleSellingPrice),
    selectedPaxPricingRow?.manualSinglePrice ?? 0,
  );
  const activeDoubleTwinPrice = getActivePrice(
    pricingMode,
    Math.round(exactGroupPrices.doubleTwinSellingPrice),
    selectedPaxPricingRow?.manualDoubleTwinPrice ?? 0,
  );
  const packageRows=pricedOperationalCostRows.filter(r=>r.dmc);
  const packageRow=packageRows[0];
  const dmc=packageRow?.dmc;
  const dmcGroup={tour:tourId||"",start:group.startDate||"",end:group.endDate||"",currency,
    paying:group.totalPassengers,complimentary:calculations.freePassengers};
  const dmcError=dmc&&(!matchesGroup(dmc,dmcGroup)||packageRows.length!==1||
    packageRow.scope!=="CORE"||packageRow.costMode!=="TOTAL"||packageRow.pricingBasis!=="GROUP_TOTAL"||
    packageRow.category!=="ADDITIONAL_SERVICE"||packageRow.totalContractCost!==packageTotal(dmc)||
    operationalCoreActualTotal(packageRow,calculations.payingPassengers,calculations.freePassengers)!==packageTotal(dmc))
    ?"The DMC package no longer matches this tour, dates, currency, group or costs. Remove it and review the rate again.":"";
  const extraRows=pricedOperationalCostRows.filter(r=>!r.dmc);
  const extraCosts=[
    ...hotels.filter(h=>h.stayType==="CORE"&&(h.supplierRateId||h.doubleTwinPerPerson||h.singlePerPerson)).map(h=>h.hotelName||h.destination||"Hotel"),
    ...fixedCostRows.filter(r=>r.unitCost>0).map(r=>r.label||r.category),
    ...extraRows.filter(r=>operationalCoreActualTotal(r,calculations.payingPassengers,calculations.freePassengers)>0).map(r=>r.label||r.category),
  ];
  const [packageReview,setPackageReview]=useState("");
  const reviewKey=dmc?JSON.stringify([dmc,dmcGroup,hotels,fixedCostRows,extraRows,complimentarySetup,pricing,activeSinglePrice,activeDoubleTwinPrice]):"";
  const needsPackageReview=!!dmc&&packageReview!==reviewKey;
  const packageWarning=dmcError||(needsPackageReview?"Review DMC inclusions, extra costs and the agency prices before saving.":"");
  const groupTier={...(selectedPaxPricingRow??createEmptyPaxPricingRow(calculations.payingPassengers)),
    calculatedDoubleTwinPrice:Math.round(exactGroupPrices.doubleTwinSellingPrice),
    calculatedSinglePrice:Math.round(exactGroupPrices.singleSellingPrice),calculatedTriplePrice:0,manualTriplePrice:0};
  const activeTriplePrice = dmc?0:getActivePrice(
    pricingMode,
    Math.round(exactGroupPrices.tripleSellingPrice),
    selectedPaxPricingRow?.manualTriplePrice ?? 0,
  );

  // Validate meal quantities across both Hotel CRM and separately arranged
  // Per-Person Services. This does not change supplier costs or NET pricing.
  const mealQuantityCheck = useMemo(() => validateMealQuantities({
    services: fixedCostRows,
    hotels,
    startDate: group.startDate,
    endDate: group.endDate,
  }), [fixedCostRows, hotels, group.startDate, group.endDate]);

  // Read-only reporting from the existing calculation results. Never feed the
  // result back into quotation rates, COMPs, supplier expenses, or saved items.
  const groupFinancialSummary = useMemo(() => buildGroupFinancialSummary({
    payingPassengers: calculations.payingPassengers,
    freePassengers: calculations.freePassengers,
    hotelPerPayingPax: calculations.fixedDoubleTwinPerPerson,
    otherPerPayingPax: calculations.fixedCostPerPerson,
    coreOperationalGroupTotal: calculations.baseOperationalTotal,
    groupLeaderAllowanceTotal: calculations.groupLeaderAllowanceTotal,
    complimentaryExpenseTotal: calculations.freeCostTotal,
    costPerPayingPax: calculations.doubleTwinNetCost,
    netSellingPerPayingPax: activeDoubleTwinPrice,
  }), [calculations, activeDoubleTwinPrice]);

  function handleApplyTemplate({
    templateId,
    templateTitle,
    items,
  }: {
    templateId: string;
    templateTitle: string;
    currency: string;
    items: BuilderQuoteItem[];
  }) {
    setTemplateId(
      templateId
    );

    setTitle(
      (prev: string) =>
        prev.trim()
          ? prev
          : templateTitle
    );

    const hydrated:
      OperationalCostRow[] =
      items.map(
        (item) => {
          const quantity =
            typeof item.quantity ===
            "number"
              ? item.quantity
              : 1;

          const unitPrice =
            typeof item.unitPrice ===
            "number"
              ? item.unitPrice
              : 0;

          const discountAmount =
            typeof item.discountAmount ===
            "number"
              ? item.discountAmount
              : 0;

          const totalCost =
            quantity *
              unitPrice -
            discountAmount;

          return {
            ...createEmptyOperationalCostRow(),

            label:
              item.title ||
              "Template Cost",

            category:
              "ADDITIONAL_SERVICE",

            scope:
              "CORE",

            costMode:
              "TOTAL",

            pricingBasis:
              "GROUP_TOTAL",

            totalContractCost:
              Math.max(
                totalCost,
                0
              ),
          };
        }
      );

    setOperationalCostRows(
      (prev: OperationalCostRow[]) => [
        ...hydrated,
        ...prev,
      ]
    );

    toast.success(
      "Template applied to operational costs"
    );
  }

  const quotePreparationBasis = JSON.stringify([tourId, group.startDate, group.endDate,
    group.totalPassengers, calculations.freePassengers, currency]);
  const activeTour = tours.find(tour => tour.id === tourId);
  const plannedStays = useMemo(() => {
    if (mode !== "create" || !activeTour || !quotePreparationDateRange(group.startDate,group.endDate)) return null;
    const stays=prepareItineraryHotelStays(activeTour,group.startDate,group.endDate);
    const expected=prepareItineraryQuoteServices(activeTour.itinerary?.trim()||activeTour.overviewItinerary,
      group.startDate,group.endDate,stays.ferries);
    return {...stays,
      operations:expected.operational.map(row=>row.category),
      visits:expected.fixed.filter(row=>row.category==="ENTRANCE").length,
    };
  }, [mode,activeTour,group.startDate,group.endDate]);
  const reviewItems=quotationReview({
    paying:group.totalPassengers, start:group.startDate, end:group.endDate,
    hasAgent:agentId ? agents.some(a=>a.id===agentId) : Boolean(recipientEmail.trim() && recipientName.trim()),
    selectedTour:Boolean(activeTour), hotels, services:fixedCostRows, operations:pricedOperationalCostRows,
    compMismatch:calculations.compCountMismatch, missingRooms:calculations.unpricedCompAccommodations,
    mealErrors:mealQuantityCheck.errors, plan:plannedStays,
    outdated:Boolean(preparedHotelBasis && preparedHotelBasis!==quotePreparationBasis),
    reconciles:groupFinancialSummary.reconciles, belowCost:groupFinancialSummary.projectedProfit<0,
    hasPrice:activeDoubleTwinPrice>0 && activeSinglePrice>0,
  });

  if(packageWarning)reviewItems.unshift({stage:dmcError?"services":"review",message:packageWarning});

  function applyEpochQuotePreparation(
    rows: PreparedQuoteHotel[],
    serviceDraft: ReturnType<typeof prepareItineraryQuoteServices>,
    warnings: string[],
    preparedBriefItinerary: string,
  ) {
    const tour = tours.find(item => item.id === tourId);
    if (!tour) return;
    if (rows.length && hotels.some(hotel => hotel.hotelName || hotel.destination || hotel.supplierRateId ||
        hotel.singlePerPerson || hotel.doubleTwinPerPerson || hotel.triplePerPerson) &&
        !window.confirm("Replace the hotel rows currently in this draft with the reviewed Epoch AI proposal?")) return;

    if (!title.trim()) setTitle(tour.title);
    const previousTitle = previousClientTitle.current;
    const preparedTitle = tour.title.trim();
    setClientDocumentTitle(current => !current.trim() || current === previousTitle ? preparedTitle : current);
    previousClientTitle.current = preparedTitle;
    if (!briefItineraryTouched && preparedBriefItinerary) {
      briefItineraryRequest.current?.abort();
      setBriefItinerary(preparedBriefItinerary);
    }
    if (!clientIncludes.trim() || clientIncludes === priorTermsDraft.current.includes) {
      const includes = tour.inclusions ?? "";
      if (includes !== clientIncludes) setClientIncludes(includes);
      priorTermsDraft.current.includes = includes;
    }
    if (!clientExcludes.trim() || clientExcludes === priorTermsDraft.current.excludes) {
      const excludes = tour.exclusions ?? "";
      if (excludes !== clientExcludes) setClientExcludes(excludes);
      priorTermsDraft.current.excludes = excludes;
    }
    if (rows.length) {
      setHotels(rows.map(({stay, rate}) => ({
        ...createEmptyHotelRow(),
        destination: stay.city,
        hotelName: stay.hotelName || "",
        nights: stay.nights,
        stayCheckIn: stay.checkIn,
        stayCheckOut: stay.checkOut,
        ...(rate ? quoteHotelSnapshot(rate, stay.city) : {}),
      })));
    }
    setPreparedHotelBasis(quotePreparationBasis);
    const previousDraft = priorServiceDraft.current;
    const fixed = mergeItineraryDraftRows(
      serviceDraft.fixed.length ? fixedCostRows.filter(row => row.label.trim() || row.unitCost > 0) : fixedCostRows,
      previousDraft.fixed, serviceDraft.fixed,
    );
    const operational = mergeItineraryDraftRows(
      serviceDraft.operational.some(row => row.category === "BUS")
        ? operationalCostRows.filter(row => JSON.stringify(row) !== JSON.stringify(createEmptyOperationalCostRow()))
        : operationalCostRows,
      previousDraft.operational, serviceDraft.operational.map(row => ({...createEmptyOperationalCostRow(), ...row})),
    );
    setFixedCostRows(fixed.rows.length ? fixed.rows : [createEmptyFixedCostRow()]);
    setOperationalCostRows(operational.rows.length ? operational.rows : [createEmptyOperationalCostRow()]);
    priorServiceDraft.current = {fixed: fixed.added, operational: operational.added};

    const pending = rows.filter(row => !row.rate).map(row => row.stay.city);
    const preparationNotes = [
      pending.length ? `Hotel rates pending: ${pending.join(", ")}.` : "",
      ...warnings,
      ...serviceDraft.notes,
      "Confirm supplier costs and review the draft inclusions and exclusions.",
    ].filter(Boolean);
    const note = `Epoch AI quote preparation — review before issuing:\n${preparationNotes.join("\n")}`;
    const previous = previousPreparationNote.current;
    previousPreparationNote.current = note;
    setInternalNotes(current => {
      const existing = previous ? current.replace(previous, "").trim() : current.trim();
      return [existing, note].filter(Boolean).join("\n\n");
    });
    toast.success("Epoch AI proposal applied to the quote draft.");
  }

  async function reloadBriefItinerary() {
    const tour = tours.find(item => item.id === tourId);
    if (!tour || briefItineraryLoading) return;
    const controller = new AbortController();
    briefItineraryRequest.current = controller;
    setBriefItineraryLoading(true);
    try {
      const draft = await fetchQuoteBriefItinerary(tour, controller.signal);
      if (controller.signal.aborted) return;
      if (draft.briefItinerary) setBriefItinerary(draft.briefItinerary);
      if (draft.warning) toast.warning(draft.warning);
    } catch {
      if (!controller.signal.aborted) toast.error("Could not reload the brief itinerary.");
    } finally {
      if (briefItineraryRequest.current === controller) {
        briefItineraryRequest.current = null;
        setBriefItineraryLoading(false);
      }
    }
  }

  function updateHotel(
    index: number,
    patch: Partial<HotelRow>
  ) {
    setHotels(
      (prev: HotelRow[]) =>
        prev.map(
          (
            row,
            i
          ) =>
            i === index
              ? {
                  ...row,
                  ...patch,
                }
              : row
        )
    );
  }

  function addHotel() {
    setHotels(
      (prev: HotelRow[]) => [
        ...prev,
        createEmptyHotelRow(),
      ]
    );
  }

  function removeHotel(
    index: number
  ) {
    setHotels(
      (prev: HotelRow[]) =>
        prev.filter(
          (
            _,
            i
          ) =>
            i !== index
        )
    );
  }

  function updateFixedCostRow(
    index: number,
    patch: Partial<FixedCostRow>
  ) {
    setFixedCostRows(
      (prev: FixedCostRow[]) =>
        prev.map(
          (
            row,
            i
          ) =>
            i === index
              ? {
                  ...row,
                  ...patch,
                }
              : row
        )
    );
  }

  function addFixedCostRow(
    row?: FixedCostRow
  ) {
      setFixedCostRows((prev: FixedCostRow[]) => [
      ...prev,
      row ?? {
      label: "",
      category: "OTHER",
      quantity: 1,
      unitCost: 0,
    },
  ]);
}

  function removeFixedCostRow(
    index: number
  ) {
    setFixedCostRows(
      (prev: FixedCostRow[]) =>
        prev.filter(
          (
            _,
            i
          ) =>
            i !== index
        )
    );
  }

  function updateOperationalCostRow(
    index: number,
    patch:
      Partial<OperationalCostRow>
  ) {
    setOperationalCostRows(
      (prev: OperationalCostRow[]) =>
        prev.map(
          (
            row,
            i
          ) =>
            i === index
              ? {
                  ...row,
                  ...patch,
                }
              : row
        )
    );
  }

  function addOperationalCostRow() {
    setOperationalCostRows(
      (prev: OperationalCostRow[]) => [
        ...prev,

        createEmptyOperationalCostRow(),
      ]
    );
  }

  function addAdditionalOperationalService(row: Partial<OperationalCostRow>) {
    setOperationalCostRows(previous => [
      ...previous,
      {...createEmptyOperationalCostRow(), ...row, category: "ADDITIONAL_SERVICE"},
    ]);
  }

  function removeOperationalCostRow(
    index: number
  ) {
    setOperationalCostRows(
      (prev: OperationalCostRow[]) =>
        prev.filter(
          (
            _,
            i
          ) =>
            i !== index
        )
    );
  }

  function updatePaxPricingRow(
    index: number,
    patch: Partial<PaxPricingRow>
  ) {
    setPaxPricingRows(
      (prev: PaxPricingRow[]) =>
        prev.map(
          (
            row,
            i
          ) =>
            i === index
              ? {
                  ...row,
                  ...patch,
                }
              : row
        )
    );
  }

  // The summary editor targets the ACTUAL paying group size, which may not
  // exist among the prefilled tiers (e.g. 24 travelers instead of 20 or 25).
  // Save an exact tier so the Agent PDF and booking conversion use this price.
  function updateCurrentGroupSellingPrice(patch: Partial<PaxPricingRow>) {
    const payingPax = calculations.payingPassengers;
    if (payingPax < 1) return;
    setPaxPricingRows((previous) => {
      const existingIndex = previous.findIndex((row) => row.paxCount === payingPax);
      if (existingIndex >= 0) {
        return previous.map((row, index) => index === existingIndex ? { ...row, ...patch } : row);
      }
      return [
        ...previous,
        {
          ...createEmptyPaxPricingRow(payingPax),
          calculatedSinglePrice: Math.round(exactGroupPrices.singleSellingPrice),
          calculatedDoubleTwinPrice: Math.round(exactGroupPrices.doubleTwinSellingPrice),
          calculatedTriplePrice: Math.round(exactGroupPrices.tripleSellingPrice),
          ...patch,
        },
      ].sort((a, b) => a.paxCount - b.paxCount);
    });
    setPricingMode("MANUAL");
  }

  function addPaxPricingRow() {
    setPaxPricingRows(
      (prev: PaxPricingRow[]) => [
        ...prev,

        createEmptyPaxPricingRow(
          0
        ),
      ]
    );
  }

  function removePaxPricingRow(
    index: number
  ) {
    setPaxPricingRows(
      (prev: PaxPricingRow[]) =>
        prev.filter(
          (
            _,
            i
          ) =>
            i !== index
        )
    );
  }

  async function onSubmit() {
    if(packageWarning){toast.error(packageWarning);return;}
    if (sourceRequest && group.totalPassengers < 1) {
      toast.error("Enter the number of paying pilgrims before saving.");
      return;
    }

    const mismatchedRate = operationalCostRows.find(row => row.supplierOperationalRate &&
      row.supplierOperationalRate.rate.currency.toUpperCase() !== currency.toUpperCase());
    if (mismatchedRate) {
      toast.error(`Choose a CRM rate in ${currency} for ${mismatchedRate.label || "the operational service"} before saving.`);
      return;
    }
    setLoading(true);

    try {
      const generatedItems: Array<{
        title: string;
        description: string;
        itemType:
          GeneratedQuoteItemType;
        optional: boolean;
        quantity: number;
        unitPrice: number;
        discountAmount: number;
        taxAmount: number;
        total: number;
        sortOrder: number;
      }> = [
        ...hotels
          .filter(
            (row) =>
              row.hotelName.trim() ||
              row.destination.trim()
          )
          .flatMap(
            (
              row,
              index
            ) => {
              const items: Array<{
                title: string;
                description: string;
                itemType:
                  GeneratedQuoteItemType;
                optional: boolean;
                quantity: number;
                unitPrice: number;
                discountAmount: number;
                taxAmount: number;
                total: number;
                sortOrder: number;
              }> = [];

              const stayLabel =
                row.stayType ===
                "CORE"
                  ? "Core"
                  : row.stayType ===
                      "PRE"
                    ? "Pre"
                    : "Post";

              if (
                toNumber(
                  row.singlePerPerson
                ) > 0
              ) {
                const total =
                  (toNumber(
                    row.singlePerPerson
                  ) *
                  toNumber(
                    row.nights
                  ) + optionalHotelExtrasPerPerson(row, 1));

                items.push({
                  title:
                    `${stayLabel} Hotel - ${
                      row.hotelName ||
                      "Unnamed"
                    } - Single`,

                  description:
                    `${
                      row.destination ||
                      "Unknown destination"
                    } / ${
                      row.nights
                    } nights / per person basis`,

                  itemType:
                    "ACCOMMODATION",

                  optional:
                    row.stayType !==
                    "CORE",

                  quantity: 1,

                  unitPrice:
                    total,

                  discountAmount: 0,

                  taxAmount: 0,

                  total,

                  sortOrder:
                    index * 3,
                });
              }

              if (
                toNumber(
                  row.doubleTwinPerPerson
                ) > 0
              ) {
                const total =
                  (toNumber(
                    row.doubleTwinPerPerson
                  ) *
                  toNumber(
                    row.nights
                  ) + optionalHotelExtrasPerPerson(row, 2));

                items.push({
                  title:
                    `${stayLabel} Hotel - ${
                      row.hotelName ||
                      "Unnamed"
                    } - Double/Twin`,

                  description:
                    `${
                      row.destination ||
                      "Unknown destination"
                    } / ${
                      row.nights
                    } nights / per person basis`,

                  itemType:
                    "ACCOMMODATION",

                  optional:
                    row.stayType !==
                    "CORE",

                  quantity: 1,

                  unitPrice:
                    total,

                  discountAmount: 0,

                  taxAmount: 0,

                  total,

                  sortOrder:
                    1 +
                    index * 3,
                });
              }

              if (
                toNumber(
                  row.triplePerPerson
                ) > 0
              ) {
                const total =
                  (toNumber(
                    row.triplePerPerson
                  ) *
                  toNumber(
                    row.nights
                  ) + optionalHotelExtrasPerPerson(row, 3));

                items.push({
                  title:
                    `${stayLabel} Hotel - ${
                      row.hotelName ||
                      "Unnamed"
                    } - Triple`,

                  description:
                    `${
                      row.destination ||
                      "Unknown destination"
                    } / ${
                      row.nights
                    } nights / per person basis`,

                  itemType:
                    "ACCOMMODATION",

                  optional:
                    row.stayType !==
                    "CORE",

                  quantity: 1,

                  unitPrice:
                    total,

                  discountAmount: 0,

                  taxAmount: 0,

                  total,

                  sortOrder:
                    2 +
                    index * 3,
                });
              }

              return items;
            }
          ),

        ...fixedCostRows
          .filter(
            (row) =>
              row.label.trim() ||
              fixedCostRowTotal(
                row
              ) > 0
          )
          .map(
            (
              row,
              index
            ) => ({
              title:
                row.label.trim() ||
                row.category,

              description:
                `Per-traveler cost / ${row.category} / qty ${row.quantity}`,

              itemType:
                row.category ===
                "FLIGHT"
                  ? ("FLIGHT" as const)
                  : ("FEE" as const),

              optional:
                false,

              quantity:
                calculations.totalTravelers,

              unitPrice:
                fixedCostRowTotal(
                  row
                ),

              discountAmount:
                0,

              taxAmount:
                0,

              total:
                fixedCostRowTotal(
                  row
                ) *
                calculations.totalTravelers,

              sortOrder:
                100 +
                index,
            })
          ),

        ...pricedOperationalCostRows
          .filter(
            (row) =>
              row.label.trim() ||
              operationalDisplayTotal(
                row,
                calculations.payingPassengers,
                calculations.freePassengers
              ) > 0
          )
          .map(
            (
              row,
              index
            ) => {
              const displayedAmount =
                operationalDisplayTotal(
                  row,
                  calculations.payingPassengers,
                  calculations.freePassengers
                );

              const scopeLabel =
                row.scope === "CORE"
                  ? "Core"
                  : row.scope ===
                      "PRE"
                    ? "Pre-Stay"
                    : "Post-Stay";

              return {
                title:
                  row.label.trim() ||
                  row.category,

                description:
                  `${scopeLabel} operational cost / ${row.category} / ${operationalDisplayBasis(row)}`,

                itemType:
                  row.category ===
                    "BUS" ||
                  row.category ===
                    "FERRY" ||
                  row.category ===
                    "TRANSFER"
                    ? ("TRANSPORT" as const)
                    : row.category ===
                          "TOUR_GUIDE" ||
                        row.category ===
                          "TOUR_MANAGER" ||
                        row.category ===
                          "ASSISTANT"
                      ? ("GUIDE" as const)
                      : ("CUSTOM" as const),

                optional:
                  row.scope !==
                  "CORE",

                quantity: 1,

                unitPrice:
                  displayedAmount,

                discountAmount:
                  0,

                taxAmount:
                  0,

                total:
                  displayedAmount,

                sortOrder:
                  300 +
                  index,
              };
            }
          ),

        ...(complimentarySetup
          .groupLeaderAllowanceEnabled &&
        calculations
          .groupLeaderAllowanceTotal >
          0
          ? [
              {
                title:
                  "Group Leader Allowance",

                description:
                  `${formatMoney(
                    complimentarySetup
                      .groupLeaderAllowancePerPayingPax,
                    currency
                  )} per paying pilgrim × ${calculations.payingPassengers} paying pilgrims`,

                itemType:
                  "CUSTOM" as const,

                optional:
                  false,

                quantity: 1,

                unitPrice:
                  calculations
                    .groupLeaderAllowanceTotal,

                discountAmount:
                  0,

                taxAmount:
                  0,

                total:
                  calculations
                    .groupLeaderAllowanceTotal,

                sortOrder:
                  400,
              },
            ]
          : []),
      ];

      const payload = {
        requestId: sourceRequest?.id,
        templateId,

        purpose,

        tourId:
          tourId ||
          null,

        departureDateId:
          departureDateId ||
          null,

        title,

        recipientName,

        recipientEmail,

        internalNotes,

        termsAndNotes,

        currency,

        agentId:
          agentId ||
          null,

        agentCompany:
          agentCompany ||
          null,

        pricingPolicy:
          "B2B_NET_AGENT_MARKUP",

        startDate:
          group.startDate ||
          null,

        endDate:
          group.endDate ||
          null,

        briefItinerary:
          briefItinerary.trim() ||
          null,

        totalPassengers:
          calculations.totalTravelers,

        freePassengers:
          calculations.freePassengers,

        payingPassengers:
          calculations.payingPassengers,

        complimentarySetup,

        costingSnapshot: {
          version: "GROUP_NET_V2",
          payingPassengers: calculations.payingPassengers,
          freePassengers: calculations.freePassengers,
          totalTravelers: calculations.totalTravelers,
          hotelSinglePerPayingPax: calculations.fixedSinglePerPerson,
          hotelDoubleTwinPerPayingPax: calculations.fixedDoubleTwinPerPerson,
          hotelTriplePerPayingPax: calculations.fixedTriplePerPerson,
          otherPerPayingPax: calculations.fixedCostPerPerson,
          coreGroupOperationalTotal: calculations.baseOperationalTotal,
          groupOperationalPerPayingPax: calculations.operationalPerPerson,
          groupLeaderAllowanceTotal: calculations.groupLeaderAllowanceTotal,
          groupLeaderAllowancePerPayingPax: calculations.leaderAllowancePerPayingPassenger,
          complimentaryExpenseTotal: calculations.freeCostTotal,
          complimentaryExpensePerPayingPax: calculations.freeCostPerPayingPassenger,
          complimentaryExpenseLines: calculations.complimentaryExpenseLines,
          unpricedCompAccommodations: calculations.unpricedCompAccommodations,
          costPerPayingPax: {
            single: calculations.singleNetCost,
            doubleTwin: calculations.doubleTwinNetCost,
            triple: calculations.tripleNetCost,
          },
          netSellingPerPayingPax: {
            single: activeSinglePrice,
            doubleTwin: activeDoubleTwinPrice,
            triple: activeTriplePrice,
          },
          rawSupplierEntries: generatedItems,
        },

        groupLeaderAllowanceTotal:
          calculations
            .groupLeaderAllowanceTotal,

        markupMode:
          pricing.markupMode,

        epochMarkupPercent:
          pricing.markupMode ===
          "PERCENTAGE"
            ? pricing
                .epochMarkupPercent
            : 0,

        epochMarkupPerPerson:
          pricing.markupMode ===
          "FIXED_PER_PERSON"
            ? pricing
                .epochMarkupPerPerson
            : 0,

        agentCommissionPercent:
          0,

        pricingMode,

        paxPricingRows:
          (dmc?[groupTier]:paxPricingRows)
            .filter(
              (row) =>
                row.paxCount >
                0
            )
            .map(
              (row) => ({
                paxCount:
                  row.paxCount,

                calculatedSinglePrice:
                  row.calculatedSinglePrice,

                calculatedDoubleTwinPrice:
                  row.calculatedDoubleTwinPrice,

                calculatedTriplePrice:
                  hotels.some((hotel) => hotel.stayType === "CORE") &&
                  hotels.filter((hotel) => hotel.stayType === "CORE")
                    .every((hotel) => toNumber(hotel.triplePerPerson) > 0)
                    ? row.calculatedTriplePrice
                    : 0,

                manualSinglePrice:
                  row.manualSinglePrice,

                manualDoubleTwinPrice:
                  row.manualDoubleTwinPrice,

                manualTriplePrice:
                  hotels.some((hotel) => hotel.stayType === "CORE") &&
                  hotels.filter((hotel) => hotel.stayType === "CORE")
                    .every((hotel) => toNumber(hotel.triplePerPerson) > 0)
                    ? row.manualTriplePrice
                    : 0,
              })
            ),

        hotels:
          hotels.map(
            (row) => ({
              hotelName:
                row.hotelName,

              destination:
                row.destination,

              stayCheckIn: row.stayCheckIn,
              stayCheckOut: row.stayCheckOut,

              nights:
                row.nights,

              singlePerPerson:
                row.singlePerPerson,

              doubleTwinPerPerson:
                row.doubleTwinPerPerson,

              triplePerPerson:
                row.triplePerPerson,

              stayType:
                row.stayType,

              supplierId:
                row.supplierId ||
                null,

              supplierName:
                row.supplierName ||
                null,

              supplierPreferred:
                row.supplierPreferred ??
                false,

              supplierServiceId:
                row.supplierServiceId ||
                null,

              supplierRateId:
                row.supplierRateId ||
                null,

              supplierRateName:
                row.supplierRateName ||
                null,

              supplierRateCurrency:
                row.supplierRateCurrency ||
                null,
              supplierRateExchange: row.supplierRateExchange ?? null,

              supplierRateValidFrom:
                row.supplierRateValidFrom ||
                null,

              supplierRateValidTo:
                row.supplierRateValidTo ||
                null,

              supplierRateValidity:
                row.supplierRateValidity ||
                null,

              supplierRateRequiresReconfirmation:
                Boolean(
                  row.supplierRateRequiresReconfirmation
                ),
              supplierOfferWarnings: row.supplierOfferWarnings ?? [],

              supplierMealBasis:
                row.supplierMealBasis ??
                null,

              // Persist the contracted supplier rate as a quote snapshot.
              // The PDF and quote editor must use the SAME frozen price and
              // unit that were used in the saved financial calculation.
              supplierSelectedMealBasis: row.supplierSelectedMealBasis ?? null,
              supplierDinnerChoices: row.supplierDinnerChoices ?? null,
              supplierSelectedDinnerChoice: row.supplierSelectedDinnerChoice ?? null,
              supplierBaseSinglePerNight: row.supplierBaseSinglePerNight ?? null,
              supplierBaseDoubleTwinPerNight: row.supplierBaseDoubleTwinPerNight ?? null,
              supplierBaseTriplePerNight: row.supplierBaseTriplePerNight ?? null,
              supplierDinnerIncluded: row.supplierDinnerIncluded ?? null,
              supplierDinnerAmount: row.supplierDinnerAmount ?? null,
              supplierDinnerUnit: row.supplierDinnerUnit ?? null,
              supplierCityTaxCurrency: row.supplierCityTaxCurrency ?? null,
              supplierCityTaxUnit: row.supplierCityTaxUnit ?? null,
              supplierCityTaxNeedsReview: row.supplierCityTaxNeedsReview === true,

              supplierCityTaxIncluded:
                row.supplierCityTaxIncluded ??
                null,

              supplierCityTaxAmount:
                row.supplierCityTaxAmount ??
                null,

              supplierPorterageIncluded:
                row.supplierPorterageIncluded ??
                null,

              supplierBeveragePackageIncluded:
                row.supplierBeveragePackageIncluded ??
                null,

              supplierBeveragePackageDescription:
                row.supplierBeveragePackageDescription ??
                null,
              supplierPorterageAvailable: row.supplierPorterageAvailable ?? null,
              supplierPorterageAmount: row.supplierPorterageAmount ?? null,
              supplierPorterageUnit: row.supplierPorterageUnit ?? null,
              supplierBeveragePackageAmount: row.supplierBeveragePackageAmount ?? null,
              supplierBeveragePackageUnit: row.supplierBeveragePackageUnit ?? null,
              supplierDinnerSelected: Boolean(row.supplierDinnerSelected),
              supplierDinnerMeals: toNumber(row.supplierDinnerMeals),
              supplierPorterageSelected: Boolean(row.supplierPorterageSelected),
              supplierBeverageSelected: Boolean(row.supplierBeverageSelected),
              supplierBeverageMeals: toNumber(row.supplierBeverageMeals),
            })
          ),

        fixedCostRows:
          fixedCostRows.map(
            (row) => ({
              label:
                row.label,

              category:
                row.category,

              quantity:
                row.quantity,

              unitCost:
                row.unitCost,
            })
          ),

        operationalCostRows:
          pricedOperationalCostRows.map(
            (row) => ({
              ...(row.dmc ? {dmc:row.dmc} : {}),
              supplierOperationalRate: row.supplierOperationalRate ?? null,
              label:
                row.label,

              category:
                row.category,

              scope:
                row.scope,

              costMode:
                row.costMode,

              pricingBasis:
                row.pricingBasis,

              totalContractCost:
                row.totalContractCost,

              dailyRate:
                row.dailyRate,

              numberOfDays:
                row.numberOfDays,

              hotelPerNight:
                row.hotelPerNight,

              hotelNights:
                row.hotelNights,
              accommodationCoveredElsewhere: row.accommodationCoveredElsewhere === true,

              airfareTransport:
                row.airfareTransport,

              mealsPerDay:
                row.mealsPerDay,

              mealDays:
                row.mealDays,

              otherExpenses:
                row.otherExpenses,

              totalCost:
                operationalDisplayTotal(
                  row,
                  calculations.payingPassengers,
                  calculations.freePassengers
                ),
            })
          ),

        clientDocumentTitle,

        clientSinglePrice:
          activeSinglePrice,

        clientDoubleTwinPrice:
          activeDoubleTwinPrice,

        clientTriplePrice:
          activeTriplePrice,

        clientIncludes,

        clientExcludes,

        paymentPolicy,

        cancellationPolicy,

        clientOfferNotes,

        validUntil:
          validUntil ||
          null,

        availabilityNotes:
          availabilityNotes ||
          null,

        nextStepNotes:
          nextStepNotes ||
          null,

        // ONE comparable per-paying-pilgrim B2B NET rate. The supplier
        // cost entries remain in costingSnapshot.rawSupplierEntries.
        // Never sum SINGLE + DOUBLE/TWIN alternatives or raw group coach rates.
        items: [{
          title: "B2B NET tour rate - Double/Twin, per paying pilgrim",
          description: `Based on ${calculations.payingPassengers} paying + ${calculations.freePassengers} complimentary passengers; alternative occupancy prices in internal costing summary`,
          itemType: "SERVICE" as const,
          optional: false,
          quantity: 1,
          unitPrice: activeDoubleTwinPrice,
          discountAmount: 0,
          taxAmount: 0,
          total: activeDoubleTwinPrice,
          sortOrder: 0,
        }],
      };

      const endpoint =
        mode === "edit" &&
        initialData?.id
          ? `/api/quotes/${initialData.id}`
          : "/api/quotes";

      const method =
        mode === "edit"
          ? "PATCH"
          : "POST";

      const res =
        await fetch(
          endpoint,
          {
            method,

            headers: {
              "Content-Type":
                "application/json",
            },

            body:
              JSON.stringify(
                payload
              ),
          }
        );

      const text =
        await res.text();

      let data: {
        ok?: boolean;

        error?: string;

        quote?: {
          id: string;
        };
        reusedDraft?: boolean;
      } = {};

      try {
        data =
          text
            ? JSON.parse(
                text
              )
            : {};
      } catch {
        console.error(
          "QUOTE_SAVE_NON_JSON_RESPONSE",
          {
            status:
              res.status,

            text,
          }
        );

        throw new Error(
          `Quote save failed. Server returned non-JSON response. Status: ${res.status}`
        );
      }

      if (
        !res.ok ||
        !data.ok ||
        !data.quote?.id
      ) {
        console.error(
          "QUOTE_SAVE_RESPONSE",
          {
            status:
              res.status,

            data,
          }
        );

        throw new Error(
          data.error ||
            `Failed to save quote. Status: ${res.status}`
        );
      }

      if (data.reusedDraft) {
        toast.info("This request already has a draft. Opening the saved quotation.");
        router.push(`/admin/quotes/${data.quote.id}/edit`);
        return;
      }

      toast.success(mode === "edit" ? "Quote updated successfully" : "Quote created successfully");
      router.push(`/admin/quotes/${data.quote.id}`);
    } catch (
      error
    ) {
      console.error(
        error
      );

      toast.error(
        error instanceof Error
          ? error.message
          : "Failed to save quote."
      );
    } finally {
      setLoading(
        false
      );
    }
  }

  return (
    <QuotationWorkspace guided={guided} editing={mode==="edit"} tour={activeTour?.title||title}
      paying={group.totalPassengers} free={calculations.freePassengers} issues={reviewItems}
      cost={formatMoney(groupFinancialSummary.costPerPayingPax,currency)} net={formatMoney(activeDoubleTwinPrice,currency)}
      panels={{
      group:<>
      <section className="overflow-hidden rounded-xl border bg-white">
        <div className="bg-[#001F3F] px-5 py-3 text-white">
          <div className="text-xs font-semibold uppercase tracking-wider text-blue-200">
            Tour planning
          </div>

          <h2 className="text-lg font-semibold">
            Pilgrimage & Requested Dates
          </h2>
        </div>

        <div className="p-5">
          <p className="mb-5 text-sm text-slate-600">
            Select the pilgrimage template. Requested travel dates determine the
            seasonal reference rate; they are not fixed departures.
          </p>

          <div className="grid gap-4 md:grid-cols-2">
            <label className="block">
              <span className="mb-1 block text-sm font-medium">
                Purpose
              </span>

              <select
                className="w-full rounded-md border p-2"
                value={purpose}
                disabled={Boolean(sourceRequest)}
                onChange={(e) =>
                  setPurpose(
                    e.target
                      .value as QuotePurpose
                  )
                }
              >
                <option value="CUSTOM_REQUEST">
                  Custom Request
                </option>

                <option value="TOUR_SETUP">
                  Tour Setup
                </option>
              </select>
            </label>

            <label className="block">
              <span className="mb-1 block text-sm font-medium">
                Title
              </span>

              <input
                className="w-full rounded-md border p-2"
                value={title}
                onChange={(e) =>
                  setTitle(
                    e.target.value
                  )
                }
                placeholder="e.g. Greece Pilgrimage Offer"
              />
            </label>

            <label className="block">
              <span className="mb-1 block text-sm font-medium">
                Tour
              </span>

              <select
                className="w-full rounded-md border p-2"
                value={tourId}
                onChange={(e) => {
                  setBriefItineraryTouched(
                    false
                  );

                  const selectedTourId = e.target.value;
                  setTourId(selectedTourId);
                  if (mode === "create" && !sourceRequest) {
                    const previousDates = suggestedQuoteDates.current;
                    const usingSuggestedDates = previousDates &&
                      previousDates.startDate === group.startDate && previousDates.endDate === group.endDate;
                    if (usingSuggestedDates || (!group.startDate && !group.endDate)) {
                      const selectedTour = tours.find(tour => tour.id === selectedTourId);
                      const scheduledDates = selectedTour ? suggestedItineraryQuoteDates(selectedTour) : null;
                      suggestedQuoteDates.current = scheduledDates;
                      setGroup(current => ({...current, ...(scheduledDates ?? {startDate: "", endDate: ""})}));
                    } else {
                      suggestedQuoteDates.current = null;
                    }
                  }
                }}
              >
                <option value="">
                  Select tour
                </option>

                {tours.map(
                  (tour) => (
                    <option
                      key={
                        tour.id
                      }
                      value={
                        tour.id
                      }
                    >
                      {
                        tour.title
                      }
                    </option>
                  )
                )}
              </select>
            </label>

            <div className="rounded-md border bg-slate-50 p-3 text-sm">
              <div className="font-medium text-slate-700">
                Pricing Policy
              </div>

              <div className="mt-1 text-slate-600">
                Requested dates determine the seasonal reference rate. There are
                no fixed departures.
              </div>
            </div>
          </div>
        </div>
      </section>

      <details className="rounded-xl border bg-slate-50 p-5">
        <summary className="cursor-pointer font-semibold text-slate-800">
          Optional: Apply a saved quote template
        </summary>

        <div className="mt-4">
          <QuoteTemplatePicker
            onApplyTemplate={
              handleApplyTemplate
            }
          />
        </div>
      </details>

      <RecipientSection
        agents={agents}
        agentId={agentId}
        agentLocked={Boolean(sourceRequest)}
        recipientName={recipientName}
        recipientEmail={recipientEmail}
        agentCompany={agentCompany}
        onAgentChange={handleAgentChange}
        onContactNameChange={setRecipientName}
        onContactEmailChange={setRecipientEmail}
        onCompanyChange={setAgentCompany}
      />

      <GroupSetupSection
        group={group}
        payingPassengers={
          calculations
            .payingPassengers
        }
        onUpdateGroup={(
          patch: Partial<GroupSetup>
        ) =>
          setGroup(
            (prev: GroupSetup) => ({
              ...prev,
              ...patch,

              freePassengers:
                prev.freePassengers,
            })
          )
        }
        toNumber={toNumber}
      />

      <ComplimentaryTravelersSection
        setup={complimentarySetup}
        payingPassengers={
          calculations
            .payingPassengers
        }
        calculatedRatioFreePlaces={
          calculations
            .calculatedRatioFreePlaces
        }
        totalComplimentaryPassengers={
          calculations
            .freePassengers
        }
        totalTravelers={
          calculations
            .totalTravelers
        }
        groupLeaderAllowanceTotal={
          calculations
            .groupLeaderAllowanceTotal
        }
        currency={currency}
        complimentaryExpenseTotal={calculations.freeCostTotal}
        complimentaryExpensePerPayingPax={calculations.freeCostPerPayingPassenger}
        complimentaryExpenseLines={calculations.complimentaryExpenseLines}
        compCountMismatch={calculations.compCountMismatch}
        unpricedCompAccommodations={calculations.unpricedCompAccommodations}
        onUpdate={(
          patch: Partial<ComplimentarySetup>
        ) =>
          setComplimentarySetup(
            (prev: ComplimentaryConfig) => ({
              ...prev,
              ...patch,
            })
          )
        }
        toNumber={toNumber}
        formatMoney={formatMoney}
      />

      </>,
      prepare:<>
      <section className="rounded-xl border border-blue-200 bg-blue-50 p-5">
        <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wide text-blue-700">
              Seasonal reference
            </div>

            <h2 className="text-lg font-semibold text-[#001F3F]">
              Seasonal Reference Rate
            </h2>

            <p className="mt-1 text-sm text-slate-600">
              {
                seasonalRateMessage
              }
            </p>
          </div>

          {seasonalRate && (
            <div className="rounded-lg border bg-white px-4 py-3 text-sm">
              <div className="font-semibold">
                {seasonalRate.season.replaceAll(
                  "_",
                  " "
                )}
              </div>

              <div className="mt-1">
                Double/Twin:{" "}
                {formatMoney(
                  seasonalRate.price,
                  seasonalRate.currency
                )}
              </div>

              <div>
                Single supplement:{" "}
                {formatMoney(
                  toNumber(
                    seasonalRate.singleSupplement
                  ),
                  seasonalRate.currency
                )}
              </div>

              <div>
                Triple reduction:{" "}
                {formatMoney(
                  toNumber(
                    seasonalRate.tripleReduction
                  ),
                  seasonalRate.currency
                )}
              </div>

              <div>
                Minimum pax basis:{" "}
                {seasonalRate.minPax ??
                  "Not specified"}
              </div>
            </div>
          )}
        </div>

        {seasonalRate?.minPax &&
          calculations.payingPassengers <
            seasonalRate.minPax && (
            <div className="mt-4 rounded-md border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
              Review required: this seasonal reference is based on at least{" "}
              {seasonalRate.minPax} paying passengers, but this quote currently
              has {calculations.payingPassengers}. Review supplier costs and the
              final NET rate before sending.
            </div>
          )}

        {seasonalRate?.notes && (
          <div className="mt-3 text-sm text-slate-600">
            Internal note:{" "}
            {seasonalRate.notes}
          </div>
        )}
      </section>

      {mode === "create" ? (
        <EpochQuotePreparation key={`draft-${quotePreparationBasis}`}
          tour={tours.find(item => item.id === tourId)}
          startDate={group.startDate} endDate={group.endDate}
          groupSize={calculations.totalTravelers} currency={currency}
          invalidPayers={group.totalPassengers<1 || !Number.isInteger(group.totalPassengers)}
          onApply={applyEpochQuotePreparation}
        />
      ) : null}
      {preparedHotelBasis && preparedHotelBasis !== quotePreparationBasis ? (
        <p role="status" className="rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          The tour, dates or group changed. Recheck the itinerary and supplier costs before using this draft.
        </p>
      ) : null}

      </>,
      hotels:<>
      <HotelsSection
        key={`hotels-${quotePreparationBasis}`}
        tourId={tourId}
        groupSize={calculations.totalTravelers}
        hotels={hotels}
        perPersonServices={fixedCostRows.map((service) => ({ label: service.label, category: service.category }))}
        currency={currency}
        startDate={group.startDate}
        endDate={group.endDate}
        payingPassengers={payingPassengers}
        onAddHotel={addHotel}
        onRemoveHotel={removeHotel}
        onUpdateHotel={updateHotel}
        hotelCostPerPerson={(hotel, occupancy) => {
          const rate = occupancy === "single"
            ? toNumber(hotel.singlePerPerson)
            : occupancy === "triple"
              ? toNumber(hotel.triplePerPerson)
              : toNumber(hotel.doubleTwinPerPerson);
          if (rate <= 0) return 0;
          const roomOccupants = occupancy === "single" ? 1 : occupancy === "triple" ? 3 : 2;
          return rate * Math.max(0, toNumber(hotel.nights)) + optionalHotelExtrasPerPerson(hotel, roomOccupants);
        }}
        formatMoney={formatMoney}
        toNumber={toNumber}
      />

      </>,
      services:<>
      <DmcPackagePanel key={JSON.stringify([dmcGroup,dmc])} current={dmc} group={dmcGroup}
        error={dmcError} extraCosts={extraCosts} remove={()=>{
          setPackageReview("");
          setOperationalCostRows(rows=>rows.filter(r=>!r.dmc));
        }} apply={rate=>{
          setPackageReview("");
          setOperationalCostRows(rows=>rows.some(r=>r.dmc)?rows:[...rows,{
            ...createEmptyOperationalCostRow(),category:"ADDITIONAL_SERVICE",label:"DMC package · "+rate.reference,
            dmc:rate,totalContractCost:packageTotal(rate)
          }]);
        }}/>
      <FixedCostsSection
        rows={fixedCostRows}
        mealQuantityCheck={mealQuantityCheck}
        totalTravelers={calculations.totalTravelers}
        currency={currency}
        onAddRow={addFixedCostRow}
        onRemoveRow={removeFixedCostRow}
        onUpdateRow={updateFixedCostRow}
        rowTotal={fixedCostRowTotal}
        sectionTotal={
          calculations
            .fixedCostsSectionTotal
        }
        formatMoney={formatMoney}
        toNumber={toNumber}
      />

      <OperationalCostsSection
        rows={extraRows}
        quoteDates={{startDate: group.startDate, endDate: group.endDate}}
        totalTravelers={calculations.totalTravelers}
        onAddAdditionalService={addAdditionalOperationalService}
        staffHotels={hotels.map((hotel) => ({
          hotelName: hotel.hotelName,
          destination: hotel.destination,
          nights: hotel.nights,
          singlePerPerson: hotel.singlePerPerson,
          stayType: hotel.stayType,
        }))}
        currency={currency}
        payingPassengers={
          calculations
            .payingPassengers
        }
        onAddRow={
          addOperationalCostRow
        }
        onRemoveRow={index=>removeOperationalCostRow(pricedOperationalCostRows.indexOf(extraRows[index]))}
        onUpdateRow={(index,patch)=>updateOperationalCostRow(pricedOperationalCostRows.indexOf(extraRows[index]),patch)}
        rowTotal={(row) =>
          operationalDisplayTotal(
            row,
            calculations.payingPassengers,
            calculations.freePassengers
          )
        }
        rowPerPerson={(row) =>
          calculations.payingPassengers >
          0
            ? operationalCoreActualTotal(
                row,
                calculations.payingPassengers,
                calculations.freePassengers
              ) /
              calculations.payingPassengers
            : 0
        }
        sectionTotal={
          calculations.baseOperationalTotal - (dmc?packageTotal(dmc):0)
        }
        formatMoney={formatMoney}
        toNumber={toNumber}
      />

      <section className="rounded-xl border p-5">
        <div className="mb-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Internal Costing
          </div>

          <h2 className="text-lg font-semibold">
            Complimentary & Group Benefit Cost
          </h2>

          <p className="mt-1 text-sm text-slate-600">
            Complimentary traveler costs and any Group Leader allowance are
            recovered across paying pilgrims.
          </p>
        </div>

        <div className="grid gap-4 md:grid-cols-5">
          <div className="rounded-lg border p-4">
            <p className="mb-2 text-sm font-medium text-slate-700">
              Paying / Free
            </p>

            <p className="text-base font-semibold">
              {
                calculations
                  .payingPassengers
              }{" "}
              +{" "}
              {
                calculations
                  .freePassengers
              }{" "}
              free
            </p>
          </div>

          <div className="rounded-lg border p-4">
            <p className="mb-2 text-sm font-medium text-slate-700">
              Net Before Free
            </p>

            <p className="text-base font-semibold">
              {formatMoney(
                calculations
                  .doubleTwinNetCostBeforeFree,
                currency
              )}
            </p>
          </div>

          <div className="rounded-lg border p-4">
            <p className="mb-2 text-sm font-medium text-slate-700">
              Free Cost Total
            </p>

            <p className="text-base font-semibold">
              {formatMoney(
                calculations
                  .freeCostTotal,
                currency
              )}
            </p>
          </div>

          <div className="rounded-lg border p-4">
            <p className="mb-2 text-sm font-medium text-slate-700">
              Free Cost / Paying Pax
            </p>

            <p className="text-base font-semibold">
              {formatMoney(
                calculations
                  .freeCostPerPayingPassenger,
                currency
              )}
            </p>
          </div>

          <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
            <p className="mb-2 text-sm font-medium text-amber-900">
              Leader Allowance
            </p>

            <p className="text-base font-semibold text-[#001F3F]">
              {formatMoney(
                calculations
                  .groupLeaderAllowanceTotal,
                currency
              )}
            </p>

            {calculations.groupLeaderAllowanceTotal > 0 && (
              <p className="mt-1 text-xs text-amber-800">
                {formatMoney(
                  calculations
                    .leaderAllowancePerPayingPassenger,
                  currency
                )}{" "}
                per paying pilgrim
              </p>
            )}
          </div>
        </div>
      </section>

      </>,
      offer:<>
      <PricingControlsSection
        pricing={pricing}
        onUpdatePricing={(
          patch: Partial<PricingControls>
        ) =>
          setPricing(
            (prev: PricingControls) => ({
              ...prev,
              ...patch,
            })
          )
        }
        toNumber={toNumber}
      />

      <section className="space-y-6 rounded-xl border p-6">
        <div>
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Agency pricing
          </div>

          <h2 className="text-lg font-semibold">
            Agency NET Offer
          </h2>

          <p className="mt-1 text-sm text-slate-600">
            This is the commercial offer the travel agency will see. Internal
            supplier costs and Epoch profit remain private.
          </p>
        </div>

        <div className="rounded-md border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
          <strong>
            NET to Travel Agency:
          </strong>{" "}
          the agency determines its own resale price and markup. Epoch does not
          calculate agent commission.
        </div>

        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <label className="block">
            <span className="mb-1 block text-sm font-medium">
              Client Document Title
            </span>

            <input
              className="w-full rounded-md border p-2"
              value={
                clientDocumentTitle
              }
              onChange={(e) =>
                setClientDocumentTitle(
                  e.target.value
                )
              }
              placeholder="e.g. Holy Land Pilgrimage Offer"
            />
          </label>
        </div>

        <div className="rounded-lg border border-slate-200 bg-slate-50 p-4">
          <h3 className="font-medium text-[#001F3F]">
            Brief Itinerary / Journey Overview
          </h3>

          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <p className="mt-1 text-sm text-slate-600">
              List each day on its own line with the names of the sites visited.
              The PDF uses the tour start date to display the date and weekday.
            </p>

            <button
              type="button"
              onClick={() => void reloadBriefItinerary()}
              disabled={!tourId || briefItineraryLoading}
              className={actionButtonClass("review") + " shrink-0"}
            >
              {briefItineraryLoading ? "Reading tour itinerary…" : "Reload from Tour"}
            </button>
          </div>

          <textarea
            className="mt-3 min-h-55 w-full resize-y rounded-md border bg-white p-4 text-sm leading-relaxed"
            placeholder={`Day 1: Acropolis, Areopagus, Plaka
Day 2: Ancient Corinth, Bema of St. Paul
Day 3: Sanctuary of Apollo, Archaeological Museum`}
            value={briefItinerary}
            onChange={(e) => {
              briefItineraryRequest.current?.abort();
              setBriefItineraryTouched(
                true
              );

              setBriefItinerary(
                e.target.value
              );
            }}
          />
        </div>

        {dmc?<p className="rounded-lg border border-indigo-200 bg-indigo-50 p-3 text-sm">The DMC package applies to {dmc.paying} paying pilgrims only. Use Review &amp; save to check or adjust this group’s selling prices. Triple pricing is unavailable for this package.</p>:<PassengerPricingSection
          tripleAvailable={
            hotels.some((hotel) => hotel.stayType === "CORE") &&
            hotels
              .filter((hotel) => hotel.stayType === "CORE")
              .every((hotel) => toNumber(hotel.triplePerPerson) > 0)
          }
          pricingMode={
            pricingMode
          }
          onPricingModeChange={
            setPricingMode
          }
          paxPricingRows={
            paxPricingRows
          }
          onAddRow={
            addPaxPricingRow
          }
          onRemoveRow={
            removePaxPricingRow
          }
          onUpdateRow={
            updatePaxPricingRow
          }
          toNumber={
            toNumber
          }
          formatMoney={
            formatMoney
          }
          currency={
            currency
          }
          seasonalReference={
            seasonalRate
              ? {
                  doubleTwin:
                    seasonalRate.price,

                  single:
                    seasonalRate.price +
                    toNumber(
                      seasonalRate.singleSupplement
                    ),

                  triple:
                    Math.max(
                      seasonalRate.price -
                        toNumber(
                          seasonalRate.tripleReduction
                        ),
                      0
                    ),

                  season:
                    seasonalRate.season.replaceAll(
                      "_",
                      " "
                    ),

                  minPax:
                    seasonalRate.minPax,
                }
              : null
          }
        />}

        <div>
          <h3 className="mb-2 font-medium">
            Included Services
          </h3>

          <IncludesExcludesBuilder
            label=""
            value={clientIncludes}
            onChange={setClientIncludes}
            type="includes"
          />
        </div>

        <div>
          <h3 className="mb-2 font-medium">
            Not Included
          </h3>

          <IncludesExcludesBuilder
            label=""
            value={clientExcludes}
            onChange={setClientExcludes}
            type="excludes"
          />
        </div>

        <div>
          <h3 className="mb-2 font-medium">
            Payment Policy
          </h3>

          <PolicySelector
            startDate={group.startDate}
            paymentValue={paymentPolicy}
            cancellationValue={cancellationPolicy}
            onSelect={(
              payment,
              cancellation
            ) => {
              setPaymentPolicy(
                payment
              );

              setCancellationPolicy(
                cancellation
              );
            }}
          />

          <textarea
            className={
              TEXTAREA_CLASS
            }
            placeholder="Payment policy"
            value={paymentPolicy}
            onChange={(e) =>
              setPaymentPolicy(
                e.target.value
              )
            }
          />
        </div>

        <div>
          <h3 className="mb-2 font-medium">
            Cancellation Policy
          </h3>

          <textarea
            className={
              TEXTAREA_CLASS
            }
            placeholder="Cancellation policy"
            value={
              cancellationPolicy
            }
            onChange={(e) =>
              setCancellationPolicy(
                e.target.value
              )
            }
          />
        </div>

        <div>
          <h3 className="mb-2 font-medium">
            Additional Notes
          </h3>

          <textarea
            className={
              TEXTAREA_CLASS
            }
            placeholder="Additional client-facing notes"
            value={
              clientOfferNotes
            }
            onChange={(e) =>
              setClientOfferNotes(
                e.target.value
              )
            }
          />
        </div>

        <QuoteValiditySection
          validUntil={validUntil}
          availabilityNotes={availabilityNotes}
          nextStepNotes={nextStepNotes}
          onValidUntilChange={setValidUntil}
          onAvailabilityNotesChange={setAvailabilityNotes}
          onNextStepNotesChange={setNextStepNotes}
        />
      </section>

      <section className="rounded-xl border p-5">
        <div className="mb-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Agency terms
          </div>

          <h2 className="text-lg font-semibold">
            Terms and conditions
          </h2>
        </div>

        <TermsSelector
          onSelect={
            setTermsAndNotes
          }
        />

        <textarea
          className="mt-4 min-h-65 w-full resize-y rounded-md border p-4 text-sm leading-relaxed"
          placeholder="Terms and conditions"
          value={
            termsAndNotes
          }
          onChange={(e) =>
            setTermsAndNotes(
              e.target.value
            )
          }
        />
      </section>

      </>,
      review:<>
      <div className="space-y-4 border-t pt-6">
        {mode==="create"&&reviewItems.length>0&&<p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <strong>Provisional figures.</strong> Missing amounts may be absent from these totals. Check all costs before using the prices below.
        </p>}
        <GroupFinancialSummarySection
          summary={groupFinancialSummary}
          currency={currency}
          pricingMode={pricingMode}
          formatMoney={formatMoney}
          calculatedSinglePrice={Math.round(exactGroupPrices.singleSellingPrice)}
          calculatedDoubleTwinPrice={Math.round(exactGroupPrices.doubleTwinSellingPrice)}
          finalSinglePrice={activeSinglePrice}
          finalDoubleTwinPrice={activeDoubleTwinPrice}
          manualSinglePrice={selectedPaxPricingRow?.manualSinglePrice ?? 0}
          manualDoubleTwinPrice={selectedPaxPricingRow?.manualDoubleTwinPrice ?? 0}
          onSetManualSingle={(value) => updateCurrentGroupSellingPrice({ manualSinglePrice: value })}
          onSetManualDoubleTwin={(value) => updateCurrentGroupSellingPrice({ manualDoubleTwinPrice: value })}
          onSetSingleSupplement={(value) => updateCurrentGroupSellingPrice({ manualSinglePrice: value === null ? 0 : Math.round((activeDoubleTwinPrice + value) * 100) / 100 })}
          onUseCalculated={() => setPricingMode("CALCULATED")}
          missingCostWarnings={mode==="create"?reviewItems.filter(i=>i.stage==="hotels"||i.stage==="services").map(i=>i.message):[
            ...mealQuantityCheck.errors.map((warning) => `Meal quantity requires correction: ${warning}`),
            ...calculations.unpricedCompAccommodations.map(
              (entry) => `COMP accommodation: ${entry}`
            ),
            ...hotels.filter((hotel) => hotel.stayType === "CORE" && toNumber(hotel.singlePerPerson) <= 0).map(
              (hotel) => `Single room rate missing: ${hotel.hotelName || hotel.destination || "Unspecified hotel"}`
            ),
            ...hotels.filter((hotel) => hotel.stayType === "CORE" && toNumber(hotel.doubleTwinPerPerson) <= 0).map(
              (hotel) => `Double/Twin room rate missing: ${hotel.hotelName || hotel.destination || "Unspecified hotel"}`
            ),
          ]}
        />

        {dmc&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-950">
          <strong>DMC package · {dmc.reference} · {formatMoney(packageTotal(dmc),dmc.currency)}</strong>
          <p className="whitespace-pre-wrap break-words">{dmc.coverage}</p>
          <p>Extra costs to check · {extraCosts.join(" · ")||"None priced separately"}</p>
          {dmcError?<p role="alert">{dmcError}</p>:<label className="mt-2 block">
            <input type="checkbox" checked={!needsPackageReview} onChange={e=>setPackageReview(e.target.checked?reviewKey:"")}/> I verified no costs overlap, checked manual prices and confirm that only the {dmc.paying}-payer tier will be saved.
          </label>}
        </div>}
        <div className="flex justify-end">
          <button
            type="button"
            onClick={onSubmit}
            disabled={loading||!!packageWarning}
            className={actionButtonClass("confirm")}
          >
            {loading
              ? mode === "edit"
                ? "Updating..."
                : "Creating..."
              : mode === "edit"
                ? "Update Draft"
                : "Save Draft"}
          </button>
        </div>
      </div>
      </>,
    }}/>
  );
}

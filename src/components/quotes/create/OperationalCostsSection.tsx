"use client";

import { useId, useState } from "react";
import {
  operationalCategoryLabels, operationalDisplayBasis, operationalRateSnapshotIssue, operationalRateUnitLabel,
  type OperationalCostCategory, type OperationalCostScope,
  type OperationalRateDates, type OperationalRateSource,
} from "@/lib/quotes/operationalSupplierRates";
import OperationalSupplierRatePicker from "./OperationalSupplierRatePicker";

export type { OperationalCostCategory, OperationalCostScope } from "@/lib/quotes/operationalSupplierRates";

export type OperationalCostMode =
  | "TOTAL"
  | "DAILY";

export type OperationalPricingBasis =
  | "GROUP_TOTAL"
  | "PER_PERSON"
  | "PER_SERVICE"
  | "PER_VEHICLE";

export type OperationalCostRow = {
  label: string;

  category: OperationalCostCategory;

  /**
   * CORE:
   * Included in the main tour costing.
   *
   * PRE / POST:
   * Optional services shown separately and not included
   * in the main tour NET rate.
   */
  scope: OperationalCostScope;

  /**
   * TOTAL:
   * Supplier gives one total contract price.
   *
   * DAILY:
   * Rate × quantity/days.
   */
  costMode: OperationalCostMode;

  /**
   * How the service should be presented / sold.
   */
  pricingBasis: OperationalPricingBasis;

  totalContractCost: number;

  dailyRate: number;
  numberOfDays: number;

  /**
   * Staff expenses.
   */
  hotelPerNight: number;
  hotelNights: number;

  /** True when the same staff room is already recovered through COMP costing. */
  accommodationCoveredElsewhere?: boolean;

  airfareTransport: number;

  mealsPerDay: number;
  mealDays: number;

  otherExpenses: number;
  supplierOperationalRate?: OperationalRateSource;
};

type Props = {
  rows: OperationalCostRow[];

  currency: string;

  payingPassengers: number;
  totalTravelers: number;
  quoteDates: OperationalRateDates;

  onAddRow: () => void;
  onAddAdditionalService: (row: Partial<OperationalCostRow>) => void;

  onRemoveRow: (index: number) => void;

  onUpdateRow: (
    index: number,
    patch: Partial<OperationalCostRow>
  ) => void;

  rowTotal: (row: OperationalCostRow) => number;

  rowPerPerson: (row: OperationalCostRow) => number;

  sectionTotal: number;

  formatMoney: (
    amount: number,
    currency?: string
  ) => string;

  toNumber: (value: unknown) => number;

  /** Hotel stay snapshots already selected in the quotation form. */
  staffHotels: Array<{
    hotelName: string;
    destination: string;
    nights: number;
    singlePerPerson: number;
    stayType: "CORE" | "PRE" | "POST";
  }>;
};

const categories = Object.entries(operationalCategoryLabels) as [OperationalCostCategory, string][];

const scopeOptions: Array<{
  value: OperationalCostScope;
  label: string;
}> = [
  {
    value: "CORE",
    label: "Core Tour",
  },
  {
    value: "PRE",
    label: "Pre-Stay",
  },
  {
    value: "POST",
    label: "Post-Stay",
  },
];

const pricingBasisOptions: Array<{
  value: OperationalPricingBasis;
  label: string;
}> = [
  {
    value: "GROUP_TOTAL",
    label: "Group Total",
  },
  {
    value: "PER_PERSON",
    label: "Per Person",
  },
  {
    value: "PER_SERVICE",
    label: "Per Service",
  },
  {
    value: "PER_VEHICLE",
    label: "Per Vehicle",
  },
];

/**
 * Soft alternating colors are used only to make long
 * quotation forms easier to follow visually.
 *
 * They do NOT indicate CORE / PRE / POST status.
 */
const rowBackgrounds = [
  "bg-amber-50/70 border-amber-200",
  "bg-emerald-50/60 border-emerald-200",
  "bg-white border-slate-200",
  "bg-blue-50/60 border-blue-200",
];

const rowHeaderBackgrounds = [
  "bg-amber-100/60 border-amber-200",
  "bg-emerald-100/50 border-emerald-200",
  "bg-slate-50 border-slate-200",
  "bg-blue-100/50 border-blue-200",
];

function supportsDetailedExpenses(
  category: OperationalCostCategory
) {
  return (
    category === "TOUR_MANAGER" ||
    category === "TOUR_GUIDE" ||
    category === "ASSISTANT" ||
    category === "DRIVER"
  );
}

function defaultCostMode(
  category: OperationalCostCategory
): OperationalCostMode {
  if (
    category === "BUS" ||
    category === "FERRY" ||
    category === "TRANSFER" ||
    category === "TRANSFERMAN" ||
    category === "ADDITIONAL_SERVICE"
  ) {
    return "TOTAL";
  }

  return "DAILY";
}

function defaultPricingBasis(
  category: OperationalCostCategory
): OperationalPricingBasis {
  switch (category) {
    case "TRANSFER":
      return "PER_VEHICLE";

    case "TRANSFERMAN":
      return "PER_SERVICE";

    case "FERRY":
      return "PER_PERSON";

    default:
      return "GROUP_TOTAL";
  }
}

function pricingBasisLabel(
  basis: OperationalPricingBasis
) {
  switch (basis) {
    case "PER_PERSON":
      return "per person";

    case "PER_SERVICE":
      return "per service";

    case "PER_VEHICLE":
      return "per vehicle";

    case "GROUP_TOTAL":
    default:
      return "group total";
  }
}

export default function OperationalCostsSection({
  rows,
  currency,
  payingPassengers,
  totalTravelers,
  quoteDates,
  onAddRow,
  onAddAdditionalService,
  onRemoveRow,
  onUpdateRow,
  rowTotal,
  rowPerPerson,
  sectionTotal,
  formatMoney,
  toNumber,
  staffHotels,
}: Props) {
  const [rateTarget, setRateTarget] = useState<number | "additional" | null>(null);
  const fieldId = useId();
  const rateSearchProps = {quoteDates, totalTravelers, currency, formatMoney, onClose: () => setRateTarget(null)};
  const quoteDateKey = `${quoteDates.startDate}-${quoteDates.endDate}`;

  function enterManualCost(index: number | "additional", scope: OperationalCostScope) {
    const adding = index === "additional";
    if (adding) onAddAdditionalService({scope, label: ""});
    else if (rows[index].supplierOperationalRate) {
      onUpdateRow(index, {scope, supplierOperationalRate: undefined, totalContractCost: 0, dailyRate: 0});
    }
    setRateTarget(null);
    const target = adding ? `${fieldId}-label-${rows.length}` : `${fieldId}-cost-${index}`;
    requestAnimationFrame(() => document.getElementById(target)?.focus());
  }
  const safePayingPassengers = Math.max(
    Math.floor(toNumber(payingPassengers)),
    1
  );

  /**
   * sectionTotal should contain CORE operational costs only.
   * PRE and POST rows must not be included by the parent form
   * when calculating this value.
   */
  const sectionPerPayingPilgrim =
    sectionTotal / safePayingPassengers;

  return (
    <section className="overflow-hidden rounded-xl border bg-white">
      {/* HEADER */}
      <div className="flex flex-col gap-3 bg-[#001F3F] px-5 py-4 text-white md:flex-row md:items-center md:justify-between">
        <div>
          <h2 className="text-lg font-semibold">
            Group Operations & Staff Expenses
          </h2>

          <p className="mt-1 max-w-4xl text-xs text-slate-200">
            Group contracts, Tour Manager and driver fees, and separately
            chargeable staff expenses. Staff single-room accommodation uses
            the selected hotel rates. Pre- and post-stay items remain optional.
          </p>
        </div>

        <button
          type="button"
          onClick={onAddRow}
          className="rounded-md border border-white/30 bg-white/10 px-4 py-2 text-sm font-medium text-white transition hover:bg-white/20"
        >
          + Add Operational Cost
        </button>
      </div>

      {/* CORE SUMMARY */}
      <div className="grid gap-4 border-b bg-slate-50 p-5 md:grid-cols-3">
        <div className="rounded-lg border bg-white p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Core Operational Total
          </div>

          <div className="mt-1 text-xl font-bold text-[#001F3F]">
            {formatMoney(sectionTotal, currency)}
          </div>
        </div>

        <div className="rounded-lg border bg-white p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Paying Pilgrims
          </div>

          <div className="mt-1 text-xl font-bold text-[#001F3F]">
            {safePayingPassengers}
          </div>
        </div>

        <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-emerald-700">
            Core Operational Cost / Paying Pilgrim
          </div>

          <div className="mt-1 text-xl font-bold text-[#001F3F]">
            {formatMoney(
              sectionPerPayingPilgrim,
              currency
            )}
          </div>
        </div>
      </div>

      {/* ROWS */}
      <div className="space-y-5 p-5">
        {rows.map((row, index) => {
          const total = rowTotal(row);
          const crmRate = row.supplierOperationalRate;
          const rateIssue = crmRate && operationalRateSnapshotIssue(crmRate, currency, totalTravelers, quoteDates);
          const categoryLabel = operationalCategoryLabels[row.category];

          const perPerson =
            row.scope === "CORE"
              ? rowPerPerson(row)
              : 0;

          const detailedExpenses =
            supportsDetailedExpenses(row.category);

          const isOptional =
            row.scope === "PRE" ||
            row.scope === "POST";

          const colorIndex =
            index % rowBackgrounds.length;

          const rowBackground =
            rowBackgrounds[colorIndex];

          const rowHeaderBackground =
            rowHeaderBackgrounds[colorIndex];

          return (
            <div
              key={index}
              className={`overflow-hidden rounded-xl border-2 shadow-sm ${rowBackground}`}
            >
              {/* ROW HEADER */}
              <div
                className={`flex flex-col gap-3 border-b px-4 py-3 md:flex-row md:items-center md:justify-between ${rowHeaderBackground}`}
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-white/80 px-2.5 py-1 text-xs font-bold text-slate-700 shadow-sm">
                      Row {index + 1}
                    </span>

                    <div className="font-semibold text-[#001F3F]">
                      {categoryLabel}
                    </div>

                    {row.scope === "CORE" && (
                      <span className="rounded-full bg-blue-100 px-2 py-1 text-[11px] font-semibold text-blue-800">
                        CORE
                      </span>
                    )}

                    {row.scope === "PRE" && (
                      <span className="rounded-full bg-amber-100 px-2 py-1 text-[11px] font-semibold text-amber-800">
                        PRE-STAY
                      </span>
                    )}

                    {row.scope === "POST" && (
                      <span className="rounded-full bg-purple-100 px-2 py-1 text-[11px] font-semibold text-purple-800">
                        POST-STAY
                      </span>
                    )}
                  </div>

                  <div className="mt-1 text-xs text-slate-500">
                    {row.label && row.label !== categoryLabel
                      ? `${row.label} — ` : ""}
                    {row.scope === "CORE"
                      ? "Internal core tour costing"
                      : "Optional add-on — excluded from main tour NET rate"}
                  </div>
                </div>

                <div className="flex flex-wrap gap-5 text-sm">
                  <div>
                    <span className="text-slate-500">
                      Total:{" "}
                    </span>

                    <span className="font-semibold">
                      {formatMoney(total, currency)}
                    </span>
                  </div>

                  {row.scope === "CORE" ? (
                    <div>
                      <span className="text-slate-500">
                        Cost / Paying Pilgrim:{" "}
                      </span>

                      <span className="font-semibold text-[#001F3F]">
                        {formatMoney(
                          perPerson,
                          currency
                        )}
                      </span>
                    </div>
                  ) : (
                    <div>
                      <span className="text-slate-500">
                        Quoted as:{" "}
                      </span>

                      <span className="font-semibold text-[#001F3F]">
                        {formatMoney(
                          total,
                          currency
                        )}{" "}
                        {pricingBasisLabel(operationalDisplayBasis(row) ?? row.pricingBasis)}
                      </span>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-5 p-4">
                {/* BASIC INFORMATION */}
                <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                  <label className="block">
                    <span className="mb-1 block text-sm font-medium">
                      Cost Scope
                    </span>

                    <select
                      className="w-full rounded-md border bg-white p-2"
                      value={row.scope}
                      onChange={(e) =>
                        onUpdateRow(index, {
                          scope:
                            e.target
                              .value as OperationalCostScope,
                        })
                      }
                      disabled={Boolean(crmRate)}
                    >
                      {scopeOptions.map((option) => (
                        <option
                          key={option.value}
                          value={option.value}
                        >
                          {option.label}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium">
                      Service / Category
                    </span>

                    <select
                      className="w-full rounded-md border bg-white p-2"
                      value={row.category}
                      onChange={(e) => {
                        const category =
                          e.target
                            .value as OperationalCostCategory;

                        const isDefaultLabel = !row.label.trim() || row.label === categoryLabel;
                        setRateTarget(null);
                        onUpdateRow(index, {
                          category,
                          label: isDefaultLabel ? "" : row.label,
                          costMode: defaultCostMode(category),
                          pricingBasis: defaultPricingBasis(category),
                        });
                      }}
                      disabled={Boolean(crmRate)}
                    >
                      {categories.filter(([value]) => value !== "ADDITIONAL_SERVICE" || row.category === value)
                        .map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium">
                      Service Details (optional)
                    </span>

                    <input
                      id={`${fieldId}-label-${index}`}
                      className="w-full rounded-md border bg-white p-2"
                      value={row.label}
                      onChange={(e) =>
                        onUpdateRow(index, {
                          label: e.target.value,
                        })
                      }
                      placeholder="e.g. Athens Airport Transfer"
                    />
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium">
                      Cost Entry Method
                    </span>

                    <select
                      className="w-full rounded-md border bg-white p-2"
                      value={row.costMode}
                      disabled={Boolean(crmRate)}
                      onChange={(e) =>
                        onUpdateRow(index, {
                          costMode:
                            e.target
                              .value as OperationalCostMode,
                        })
                      }
                    >
                      <option value="TOTAL">
                        Total Cost
                      </option>

                      <option value="DAILY">
                        Rate × Quantity / Days
                      </option>
                    </select>
                  </label>

                  <label className="block">
                    <span className="mb-1 block text-sm font-medium">
                      Quotation Basis
                    </span>

                    <select
                      className="w-full rounded-md border bg-white p-2"
                      value={row.pricingBasis}
                      disabled={Boolean(crmRate)}
                      onChange={(e) =>
                        onUpdateRow(index, {
                          pricingBasis:
                            e.target
                              .value as OperationalPricingBasis,
                        })
                      }
                    >
                      {pricingBasisOptions.map(
                        (option) => (
                          <option
                            key={option.value}
                            value={option.value}
                          >
                            {option.label}
                          </option>
                        )
                      )}
                    </select>
                  </label>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <button type="button" onClick={() => setRateTarget(rateTarget === index ? null : index)}
                    className="rounded-md border bg-white px-3 py-2 font-semibold text-[#001F3F]">
                    {crmRate ? "Change CRM rate" : "Find CRM rate"}
                  </button>
                  {crmRate && <span>
                    {crmRate.supplierName} · {crmRate.rate.name} · {formatMoney(crmRate.rate.amount, crmRate.rate.currency)} {operationalRateUnitLabel(crmRate.rate.unit)}
                    {" · "}{crmRate.dates.startDate}{crmRate.dates.endDate !== crmRate.dates.startDate && ` to ${crmRate.dates.endDate}`}
                  </span>}
                  {crmRate && <button type="button"
                    onClick={() => enterManualCost(index, row.scope)}
                    className="font-medium underline">Enter manual cost</button>}
                </div>
                {rateIssue && <p role="status" className="text-sm text-amber-900">{rateIssue}</p>}
                {rateTarget === index && <OperationalSupplierRatePicker
                  key={`${index}-${row.category}-${row.scope}-${quoteDateKey}`}
                  {...rateSearchProps} category={row.category} initialScope={row.scope} changingScope={Boolean(crmRate)}
                  initialDates={crmRate && crmRate.quoteDates.startDate === quoteDates.startDate &&
                    crmRate.quoteDates.endDate === quoteDates.endDate ? crmRate.dates : undefined}
                  onSelect={rate => {onUpdateRow(index, rate); setRateTarget(null);}}
                  onManual={scope => enterManualCost(index, scope)}
                />}

                {/* COST ENTRY */}
                <div className="rounded-lg border bg-white/80 p-4">
                  {row.costMode === "TOTAL" ? (
                    <div className="max-w-sm">
                      <label className="block">
                        <span className="mb-1 block text-sm font-medium">
                          Total Cost
                        </span>

                        <input
                          id={`${fieldId}-cost-${index}`}
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full rounded-md border bg-white p-2"
                          value={row.totalContractCost}
                          readOnly={Boolean(crmRate)}
                          onChange={(e) =>
                            onUpdateRow(index, {
                              totalContractCost:
                                toNumber(
                                  e.target.value
                                ),
                            })
                          }
                          placeholder="e.g. 9600"
                        />
                      </label>

                      <p className="mt-2 text-xs text-slate-500">
                        Use this when the supplier gives one total amount
                        for the service.
                      </p>
                    </div>
                  ) : (
                    <div className="grid max-w-2xl gap-4 md:grid-cols-2">
                      <label className="block">
                        <span className="mb-1 block text-sm font-medium">
                          Rate
                        </span>

                        <input
                          id={`${fieldId}-cost-${index}`}
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full rounded-md border bg-white p-2"
                          value={row.dailyRate}
                          readOnly={Boolean(crmRate)}
                          onChange={(e) =>
                            onUpdateRow(index, {
                              dailyRate:
                                toNumber(
                                  e.target.value
                                ),
                            })
                          }
                        />
                      </label>

                      <label className="block">
                        <span className="mb-1 block text-sm font-medium">
                          Quantity / Days / Services
                        </span>

                        <input
                          type="number"
                          min="0"
                          step={crmRate?.rate.unit === "PER_HOUR" ? "any" : "1"}
                          className="w-full rounded-md border bg-white p-2"
                          value={row.numberOfDays}
                          onChange={(e) =>
                            onUpdateRow(index, {
                              numberOfDays:
                                toNumber(
                                  e.target.value
                                ),
                            })
                          }
                        />
                      </label>
                    </div>
                  )}
                </div>

                {/* STAFF EXPENSES */}
                {detailedExpenses && (
                  <div className="rounded-lg border border-blue-100 bg-white/70 p-4">
                    <div className="mb-4">
                      <h3 className="font-semibold text-[#001F3F]">
                        Additional Staff Expenses
                      </h3>

                      <p className="mt-1 text-xs text-slate-600">
                        Staff fees and separately charged meals, travel and other services. Group costs are allocated once across paying pilgrims.
                      </p>
                    </div>

                    <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
                      {(row.category === "TOUR_MANAGER" || row.category === "DRIVER") ? (
                        <div className="md:col-span-2 xl:col-span-5 rounded-lg border border-blue-200 bg-blue-50/60 p-3">
                          <div className="font-semibold text-sm text-[#001F3F]">
                            Single-room accommodation - from Hotels
                          </div>
                          <p className="mt-1 text-xs text-slate-600">
                            The Hotel section provides the Single rate and number of nights. There is no separate staff nightly-rate input.
                          </p>
                          {staffHotels.filter((hotel) => hotel.stayType === row.scope && toNumber(hotel.nights) > 0).map((hotel, hotelIndex) => {
                            const nights = Math.max(0, toNumber(hotel.nights));
                            const rate = Math.max(0, toNumber(hotel.singlePerPerson));
                            return (
                              <div key={`${hotel.hotelName}-${hotelIndex}`} className="mt-2 flex flex-wrap justify-between gap-2 text-sm">
                                <span>{hotel.hotelName || hotel.destination || "Unnamed hotel"} - {nights} nights</span>
                                <span className={rate > 0 ? "font-medium" : "font-semibold text-red-700"}>
                                  {rate > 0 ? `${formatMoney(rate, currency)} / night` : "Single rate missing - confirm before issuing"}
                                </span>
                              </div>
                            );
                          })}
                          {staffHotels.filter((hotel) => hotel.stayType === row.scope && toNumber(hotel.nights) > 0).length === 0 && (
                            <p className="mt-2 text-sm text-amber-800">No hotels selected for this cost scope.</p>
                          )}
                          <label className="mt-3 flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={Boolean(row.accommodationCoveredElsewhere)}
                              onChange={(event) => onUpdateRow(index, { accommodationCoveredElsewhere: event.target.checked })}
                            />
                            Accommodation already included in COMP or another cost line - do not add twice
                          </label>
                          <div className="mt-2 text-sm font-semibold text-[#001F3F]">
                            Staff hotel expense in this row: {formatMoney(toNumber(row.hotelPerNight) * toNumber(row.hotelNights), currency)}
                          </div>
                        </div>
                      ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium">
                            Hotel / Night
                          </span>

                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            className="w-full rounded-md border bg-white p-2"
                            value={row.hotelPerNight}
                            onChange={(e) =>
                              onUpdateRow(index, {
                                hotelPerNight:
                                  toNumber(
                                    e.target.value
                                  ),
                              })
                            }
                          />
                        </label>

                        <label className="block">
                          <span className="mb-1 block text-xs font-medium">
                            Nights
                          </span>

                          <input
                            type="number"
                            min="0"
                            step="1"
                            className="w-full rounded-md border bg-white p-2"
                            value={row.hotelNights}
                            onChange={(e) =>
                              onUpdateRow(index, {
                                hotelNights:
                                  toNumber(
                                    e.target.value
                                  ),
                              })
                            }
                          />
                        </label>
                      </div>

                      )}

                      <label className="block">
                        <span className="mb-1 block text-xs font-medium">
                          Airfare / Transportation
                        </span>

                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full rounded-md border bg-white p-2"
                          value={row.airfareTransport}
                          onChange={(e) =>
                            onUpdateRow(index, {
                              airfareTransport:
                                toNumber(
                                  e.target.value
                                ),
                            })
                          }
                        />
                      </label>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="block">
                          <span className="mb-1 block text-xs font-medium">
                            Meals / Day
                          </span>

                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            className="w-full rounded-md border bg-white p-2"
                            value={row.mealsPerDay}
                            onChange={(e) =>
                              onUpdateRow(index, {
                                mealsPerDay:
                                  toNumber(
                                    e.target.value
                                  ),
                              })
                            }
                          />
                        </label>

                        <label className="block">
                          <span className="mb-1 block text-xs font-medium">
                            Meal Days
                          </span>

                          <input
                            type="number"
                            min="0"
                            step="1"
                            className="w-full rounded-md border bg-white p-2"
                            value={row.mealDays}
                            onChange={(e) =>
                              onUpdateRow(index, {
                                mealDays:
                                  toNumber(
                                    e.target.value
                                  ),
                              })
                            }
                          />
                        </label>
                      </div>

                      <label className="block">
                        <span className="mb-1 block text-xs font-medium">
                          Other Expenses
                        </span>

                        <input
                          type="number"
                          min="0"
                          step="0.01"
                          className="w-full rounded-md border bg-white p-2"
                          value={row.otherExpenses}
                          onChange={(e) =>
                            onUpdateRow(index, {
                              otherExpenses:
                                toNumber(
                                  e.target.value
                                ),
                            })
                          }
                          placeholder="Taxi, visa, parking..."
                        />
                      </label>

                      <div className="rounded-md border bg-white p-3 text-sm">
                        <div className="text-xs text-slate-500">
                          Total Staff Cost
                        </div>

                        <div className="mt-1 font-semibold text-[#001F3F]">
                          {formatMoney(
                            total,
                            currency
                          )}
                        </div>
                      </div>
                    </div>
                  </div>
                )}

                {/* OPTIONAL SERVICE EXPLANATION */}
                {isOptional && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-4">
                    <div className="text-sm font-semibold text-amber-900">
                      Optional{" "}
                      {row.scope === "PRE"
                        ? "Pre-Stay"
                        : "Post-Stay"}{" "}
                      Service
                    </div>

                    <p className="mt-1 text-sm text-amber-800">
                      This service will be quoted separately and will not
                      increase the main tour NET rate.
                    </p>

                    <div className="mt-3 text-sm">
                      <span className="text-slate-600">
                        Client quotation:
                      </span>{" "}

                      <span className="font-semibold text-[#001F3F]">
                        {formatMoney(
                          total,
                          currency
                        )}{" "}
                        {pricingBasisLabel(operationalDisplayBasis(row) ?? row.pricingBasis)}
                      </span>
                    </div>
                  </div>
                )}

                {/* FOOTER */}
                <div className="flex flex-col gap-3 border-t border-slate-300/70 pt-4 md:flex-row md:items-center md:justify-between">
                  <div className="text-sm text-slate-600">
                    {row.scope === "CORE" ? (
                      <>
                        Cost recovered over{" "}
                        <span className="font-semibold text-[#001F3F]">
                          {safePayingPassengers}
                        </span>{" "}
                        paying pilgrims.
                      </>
                    ) : (
                      <>
                        Separate optional{" "}
                        {row.scope === "PRE"
                          ? "pre-stay"
                          : "post-stay"}{" "}
                        service —{" "}
                        <span className="font-semibold">
                          not included in the core tour rate.
                        </span>
                      </>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      {setRateTarget(null); onRemoveRow(index);}
                    }
                    disabled={rows.length === 1}
                    className="rounded-md border border-red-200 bg-white px-4 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    Remove
                  </button>
                </div>
              </div>
            </div>
          );
        })}

        {/* BOTTOM ADD BUTTON */}
        <div className="flex flex-wrap justify-center gap-3 border-t pt-5">
          <button
            type="button"
            onClick={onAddRow}
            className="rounded-lg border-2 border-dashed border-[#001F3F]/30 bg-slate-50 px-8 py-3 text-sm font-semibold text-[#001F3F] transition hover:border-[#001F3F]/60 hover:bg-blue-50"
          >
            + Add Another Operational Cost
          </button>
          <button type="button" onClick={() => setRateTarget(rateTarget === "additional" ? null : "additional")}
            className="rounded-lg bg-[#001F3F] px-6 py-3 text-sm font-semibold text-white">
            + Add Additional Service
          </button>
        </div>
        {rateTarget === "additional" && <OperationalSupplierRatePicker
          key={quoteDateKey} {...rateSearchProps} category="ADDITIONAL_SERVICE" initialScope="CORE" changingScope adding
          onSelect={rate => {onAddAdditionalService(rate); setRateTarget(null);}}
          onManual={scope => enterManualCost("additional", scope)}
        />}
      </div>
    </section>
  );
}

"use client";

import {
  useMemo,
  useRef,
  useState,
} from "react";
import { useRouter } from "next/navigation";
import {
  CalendarDays,
  FileText,
  Star,
  Upload,
  X,
} from "lucide-react";
import { toast } from "sonner";
import {
  invoiceMimeTypeFromFilename,
  isInvoiceMimeType,
  MAX_INVOICE_DRAFT_BYTES,
} from "@/lib/epoch-ai/finance/invoiceDocument";
import { readInvoiceDraftResponse } from "@/lib/epoch-ai/finance/readInvoiceDraftResponse";
import { invoiceEntryAdvice } from "@/lib/epoch-ai/finance/invoiceEntryAdvice";
import InvoiceSupplierRegistration, { type RegisteredInvoiceSupplier } from "./InvoiceSupplierRegistration";

type InvoiceDraft = Awaited<ReturnType<typeof readInvoiceDraftResponse>>;

type Service = {
  id: string;
  name: string;
  type: string;
  country: string | null;
  city: string | null;
  description: string | null;
  notes: string | null;
};

type Rate = {
  id: string;
  serviceId: string | null;
  name: string;
  description: string | null;
  validFrom: string;
  validTo: string;
  amount: string;
  currency: string;
  unit: string;
  roomType: string | null;
  mealBasis: string | null;
  minPax: number | null;
  maxPax: number | null;
  breakfastIncluded: boolean | null;
  dinnerIncluded: boolean | null;
  dinnerAmount: string | null;
  dinnerUnit: string | null;
  dinnerNotes: string | null;
  cityTaxIncluded: boolean;
  cityTaxAmount: string | null;
  cityTaxCurrency: string | null;
  cityTaxUnit: string | null;
  porterageAvailable: boolean | null;
  porterageIncluded: boolean | null;
  porterageAmount: string | null;
  porterageUnit: string | null;
  beveragePackageIncluded: boolean | null;
  beveragePackageDescription: string | null;
  beveragePackageAmount: string | null;
  beveragePackageUnit: string | null;
  beverageNotes: string | null;
  freePlaces: string | null;
  freePlaceRatio: number | null;
  freePlaceMax: number | null;
  freePlaceNotes: string | null;
  minimumRooms: number | null;
  minimumNights: number | null;
  rateRestrictions: string | null;
  supplements: string | null;
  reductions: string | null;
  singleSupplement: string | null;
  tripleReduction: string | null;
  childRate: string | null;
  extraBedRate: string | null;
  driverRoomIncluded: boolean | null;
  driverMealIncluded: boolean | null;
  guideRoomIncluded: boolean | null;
  guideMealIncluded: boolean | null;
  tourManagerRoomIncluded: boolean | null;
  tourManagerMealIncluded: boolean | null;
  cancellationTerms: string | null;
  paymentTerms: string | null;
  depositRequired: boolean | null;
  depositAmount: string | null;
  depositPercent: string | null;
  paymentDeadlineDays: number | null;
  rateSource: string | null;
  supplierReference: string | null;
  lastVerifiedAt: string | null;
  internalRateNotes: string | null;
  notes: string | null;
};

type ContractInstallment = {
  id: string;
  label: string;
  paymentType: string;
  dueDate: string | null;
  amount: string | null;
  percent: string | null;
  warningDays: number;
  sortOrder: number;
};

type SupplierContract = {
  id: string;
  supplierId: string;
  title: string;
  reference: string | null;
  version: number;
  currency: string | null;
  paymentSchedule: ContractInstallment[];
};

type Supplier = {
  id: string;
  name: string;
  legalName: string | null;
  preferred: boolean;
  country: string | null;
  city: string | null;
  defaultCurrency: string;
  services: Service[];
  rates: Rate[];
  contracts: SupplierContract[];
};

type Tour = {
  id: string;
  title: string;
  departureDates: Array<{
    id: string;
    date: string;
  }>;
};

type Booking = {
  id: string;
  bookingReference: string;
  bookingDisplayCode: string | null;
  tourTitleSnapshot: string;
};

type SupplierDocumentType =
  | "PROFORMA"
  | "DEPOSIT_INVOICE"
  | "FINAL_INVOICE"
  | "CREDIT_NOTE";

const DOCUMENT_TYPE_OPTIONS: Array<{
  value: SupplierDocumentType;
  label: string;
  help: string;
}> = [
  {
    value: "PROFORMA",
    label: "Proforma",
    help: "Operational payment request; kept outside final purchase invoices in Accounting.",
  },
  {
    value: "DEPOSIT_INVOICE",
    label: "Deposit Invoice",
    help: "Supplier invoice/request for an advance or deposit payment.",
  },
  {
    value: "FINAL_INVOICE",
    label: "Final Invoice",
    help: "Final supplier liability for the service or group.",
  },
  {
    value: "CREDIT_NOTE",
    label: "Credit Note",
    help: "Records a supplier credit. No payment will be due on this record.",
  },
];

const SERVICE_CATEGORY_OPTIONS = [
  ["ACCOMMODATION", "Hotels / Accommodation"],
  ["TRANSPORT", "Transportation / Coach / Transfers"],
  ["MEAL", "Restaurants / Meals"],
  ["GUIDE", "Local Guides"],
  ["TOUR_MANAGER", "Tour Managers"],
  ["ENTRANCE", "Entrance Fees / Attractions"],
  ["MASS_ARRANGEMENT", "Mass Arrangements"],
  ["CHURCH_RESERVATION", "Church / Shrine Reservations"],
  ["TICKET", "Tickets"],
  ["RAIL", "Rail"],
  ["FERRY", "Ferry"],
  ["CRUISE", "Cruise"],
  ["FLIGHT", "Flights"],
  ["INSURANCE", "Insurance"],
  ["DMC_SERVICE", "DMC / Ground Services"],
  ["OTHER", "Other"],
] as const;

const MAX_FILE_SIZE =
  10 * 1024 * 1024;

function serviceTypeLabel(
  type: string,
) {
  const match =
    SERVICE_CATEGORY_OPTIONS.find(
      ([value]) =>
        value === type,
    );

  if (match) {
    return match[1];
  }

  return type
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(
      /\b\w/g,
      (value) =>
        value.toUpperCase(),
    );
}

function rateUnitLabel(
  unit: string,
) {
  return unit
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(
      /\b\w/g,
      (value) =>
        value.toUpperCase(),
    );
}

function moneyValue(
  value: string | null,
  currency: string,
) {
  if (
    value === null ||
    value === ""
  ) {
    return "—";
  }

  const parsed =
    Number(value);

  if (
    !Number.isFinite(
      parsed,
    )
  ) {
    return `${currency} ${value}`;
  }

  return new Intl.NumberFormat(
    "en-GB",
    {
      style: "currency",
      currency,
      maximumFractionDigits: 2,
    },
  ).format(parsed);
}

function parseEuropeanDate(
  value: string,
) {
  const trimmed =
    value.trim();

  if (!trimmed) {
    return "";
  }

  const match =
    trimmed.match(
      /^(\d{2})\/(\d{2})\/(\d{4})$/,
    );

  if (!match) {
    return null;
  }

  const day =
    Number(match[1]);

  const month =
    Number(match[2]);

  const year =
    Number(match[3]);

  const date =
    new Date(
      Date.UTC(
        year,
        month - 1,
        day,
        12,
        0,
        0,
      ),
    );

  if (
    date.getUTCFullYear() !==
      year ||
    date.getUTCMonth() !==
      month - 1 ||
    date.getUTCDate() !==
      day
  ) {
    return null;
  }

  return `${String(
    year,
  ).padStart(
    4,
    "0",
  )}-${String(
    month,
  ).padStart(
    2,
    "0",
  )}-${String(
    day,
  ).padStart(
    2,
    "0",
  )}`;
}

function europeanDateFromIso(
  value: string,
) {
  const directMatch =
    value.match(
      /^(\d{4})-(\d{2})-(\d{2})/,
    );

  if (directMatch) {
    return `${directMatch[3]}/${directMatch[2]}/${directMatch[1]}`;
  }

  const date =
    new Date(value);

  if (
    Number.isNaN(
      date.getTime(),
    )
  ) {
    return value;
  }

  return new Intl.DateTimeFormat(
    "en-GB",
    {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "UTC",
    },
  ).format(date);
}

function formatDateTyping(
  value: string,
) {
  const digits =
    value
      .replace(
        /\D/g,
        "",
      )
      .slice(
        0,
        8,
      );

  if (
    digits.length <= 2
  ) {
    return digits;
  }

  if (
    digits.length <= 4
  ) {
    return `${digits.slice(
      0,
      2,
    )}/${digits.slice(
      2,
    )}`;
  }

  return `${digits.slice(
    0,
    2,
  )}/${digits.slice(
    2,
    4,
  )}/${digits.slice(
    4,
  )}`;
}

function normalize(
  value:
    | string
    | null
    | undefined,
) {
  return value
    ?.trim()
    .toLocaleLowerCase() ??
    "";
}

function uniqueSorted(
  values: Array<
    string | null
  >,
) {
  return Array.from(
    new Set(
      values
        .map(
          (value) =>
            value?.trim() ??
            "",
        )
        .filter(Boolean),
    ),
  ).sort((a, b) =>
    a.localeCompare(b),
  );
}

function lowestRateAmount(
  supplier: Supplier,
  category: string,
  country: string,
  city: string,
) {
  const matchingServiceIds =
    new Set(
      supplier.services
        .filter(
          (service) =>
            service.type ===
              category &&
            (!country ||
              normalize(
                service.country ??
                  supplier.country,
              ) ===
                normalize(
                  country,
                )) &&
            (!city ||
              normalize(
                service.city ??
                  supplier.city,
              ) ===
                normalize(
                  city,
                )),
        )
        .map(
          (service) =>
            service.id,
        ),
    );

  const values =
    supplier.rates
      .filter(
        (rate) =>
          !rate.serviceId ||
          matchingServiceIds.has(
            rate.serviceId,
          ),
      )
      .map(
        (rate) =>
          Number(
            rate.amount,
          ),
      )
      .filter(
        (value) =>
          Number.isFinite(
            value,
          ),
      );

  return values.length
    ? Math.min(...values)
    : Number.POSITIVE_INFINITY;
}

export default function SupplierPayableForm({
  suppliers: supplierRecords,
  tours,
  bookings,
}: {
  suppliers: Supplier[];
  tours: Tour[];
  bookings: Booking[];
}) {
  const router =
    useRouter();
  const [registeredSuppliers, setRegisteredSuppliers] = useState<Supplier[]>([]);
  const suppliers = useMemo(() => [
    ...supplierRecords,
    ...registeredSuppliers.filter((item) => !supplierRecords.some((record) => record.id === item.id)),
  ], [supplierRecords, registeredSuppliers]);

  const [
    category,
    setCategory,
  ] = useState("");

  const [
    countryFilter,
    setCountryFilter,
  ] = useState("");

  const [
    cityFilter,
    setCityFilter,
  ] = useState("");

  const [
    supplierId,
    setSupplierId,
  ] = useState("");

  const [
    contractId,
    setContractId,
  ] = useState("");

  const [
    serviceId,
    setServiceId,
  ] = useState("");

  const [
    rateId,
    setRateId,
  ] = useState("");

  const [
    tourId,
    setTourId,
  ] = useState("");

  const [
    departureDateId,
    setDepartureDateId,
  ] = useState("");

  const [
    bookingId,
    setBookingId,
  ] = useState("");

  const [
    documentType,
    setDocumentType,
  ] = useState<SupplierDocumentType>(
    "FINAL_INVOICE",
  );

  const [
    currency,
    setCurrency,
  ] = useState(
    "EUR",
  );

  const [
    contractedAmount,
    setContractedAmount,
  ] = useState("");

  const [
    approvedAmount,
    setApprovedAmount,
  ] = useState("");

  const [
    creditAmount,
    setCreditAmount,
  ] = useState(
    "0",
  );

  const [
    invoiceDate,
    setInvoiceDate,
  ] = useState("");

  const [
    dueDate,
    setDueDate,
  ] = useState("");

  const [
    invoiceFile,
    setInvoiceFile,
  ] =
    useState<File | null>(
      null,
    );
  const [invoiceDraft, setInvoiceDraft] = useState<InvoiceDraft | null>(null);
  const [invoiceAnalyzing, setInvoiceAnalyzing] = useState(false);
  const [invoiceAnalysisError, setInvoiceAnalysisError] = useState("");
  const [registeringInvoiceSupplier, setRegisteringInvoiceSupplier] = useState(false);
  const invoiceSupplierName = invoiceDraft?.draft.supplierName?.trim() ?? "";
  const entryAdvice = invoiceDraft ? invoiceEntryAdvice(invoiceDraft.draft) : "REVIEW";
  const reviewAsOverhead = entryAdvice === "ADDITIONAL_EXPENSE" || entryAdvice === "REVIEW_OVERHEAD";
  const invoiceSupplierMatches = invoiceSupplierName ? suppliers.filter((item) =>
    [item.name, item.legalName].some((name) => normalize(name) === normalize(invoiceSupplierName)),
  ) : [];

  const [
    loading,
    setLoading,
  ] =
    useState(false);

  // Suppliers without services remain available for manual payable entry.
  // The selected payable category is not inferred from an absent service.
  const countries = useMemo(
    () => uniqueSorted(
      suppliers.flatMap((supplier) => {
        const matchingServices = supplier.services.filter(
          (service) => !category || service.type === category,
        );
        if (supplier.services.length === 0) {
          return [supplier.country];
        }
        return matchingServices.map(
          (service) => service.country ?? supplier.country,
        );
      }),
    ),
    [suppliers, category],
  );

  const cities = useMemo(
    () => uniqueSorted(
      suppliers.flatMap((supplier) => {
        if (supplier.services.length === 0) {
          return !countryFilter ||
            normalize(supplier.country) === normalize(countryFilter)
            ? [supplier.city]
            : [];
        }
        return supplier.services
          .filter((service) =>
            (!category || service.type === category) &&
            (!countryFilter ||
              normalize(service.country ?? supplier.country) ===
                normalize(countryFilter)),
          )
          .map((service) => service.city ?? supplier.city);
      }),
    ),
    [suppliers, category, countryFilter],
  );

  const filteredSuppliers = useMemo(() => {
    if (!category) return [];

    return suppliers
      .filter((supplier) => {
        if (supplier.services.length === 0) {
          return (
            (!countryFilter ||
              normalize(supplier.country) === normalize(countryFilter)) &&
            (!cityFilter ||
              normalize(supplier.city) === normalize(cityFilter))
          );
        }
        return supplier.services.some((service) =>
          service.type === category &&
          (!countryFilter ||
            normalize(service.country ?? supplier.country) ===
              normalize(countryFilter)) &&
          (!cityFilter ||
            normalize(service.city ?? supplier.city) ===
              normalize(cityFilter)),
        );
      })
      .sort((a, b) => {
        if (a.preferred !== b.preferred) return a.preferred ? -1 : 1;
        const aRate = lowestRateAmount(a, category, countryFilter, cityFilter);
        const bRate = lowestRateAmount(b, category, countryFilter, cityFilter);
        if (aRate !== bRate) return aRate - bRate;
        return a.name.localeCompare(b.name);
      });
  }, [suppliers, category, countryFilter, cityFilter]);

  const supplier =
    filteredSuppliers.find(
      (item) =>
        item.id ===
        supplierId,
    ) ??
    suppliers.find(
      (item) =>
        item.id ===
        supplierId,
    );

  const selectedContract = supplier?.contracts.find(
    (contract) => contract.id === contractId,
  ) ?? null;

  const contractCurrencyMismatch = Boolean(
    selectedContract?.currency &&
      selectedContract.currency.trim().toUpperCase() !== currency.trim().toUpperCase(),
  );

  const services =
    useMemo(
      () =>
        supplier?.services.filter(
          (service) =>
            (!category ||
              service.type ===
                category) &&
            (!countryFilter ||
              normalize(
                service.country ??
                  supplier.country,
              ) ===
                normalize(
                  countryFilter,
                )) &&
            (!cityFilter ||
              normalize(
                service.city ??
                  supplier.city,
              ) ===
                normalize(
                  cityFilter,
                )),
        ) ?? [],
      [
        supplier,
        category,
        countryFilter,
        cityFilter,
      ],
    );

  const selectedService =
    services.find(
      (item) =>
        item.id ===
        serviceId,
    ) ?? null;

  const rates =
    useMemo(
      () =>
        (supplier?.rates.filter(
          (rate) =>
            !serviceId ||
            !rate.serviceId ||
            rate.serviceId ===
              serviceId,
        ) ?? [])
          .slice()
          .sort(
            (a, b) => {
              const amountA =
                Number(
                  a.amount,
                );

              const amountB =
                Number(
                  b.amount,
                );

              if (
                Number.isFinite(
                  amountA,
                ) &&
                Number.isFinite(
                  amountB,
                ) &&
                amountA !==
                  amountB
              ) {
                return amountA -
                  amountB;
              }

              return a.name.localeCompare(
                b.name,
              );
            },
          ),
      [
        supplier,
        serviceId,
      ],
    );

  const selectedRate =
    rates.find(
      (item) =>
        item.id ===
        rateId,
    ) ?? null;

  const selectedTour =
    tours.find(
      (item) =>
        item.id ===
        tourId,
    );

  const balancePreview =
    useMemo(() => {
      const approved =
        Number(
          approvedAmount ||
            0,
        );

      const credit =
        Number(
          creditAmount ||
            0,
        );

      if (
        documentType ===
        "CREDIT_NOTE"
      ) {
        return 0;
      }

      return Math.max(
        0,
        approved -
          credit,
      );
    }, [
      approvedAmount,
      creditAmount,
      documentType,
    ]);

  function resetSupplierChoice() {
    setContractId("");
    setSupplierId("");
    setServiceId("");
    setRateId("");
    setContractedAmount("");
  }

  function chooseCategory(
    value: string,
  ) {
    setCategory(
      value,
    );
    setCountryFilter("");
    setCityFilter("");
    resetSupplierChoice();
  }

  function chooseCountry(
    value: string,
  ) {
    setCountryFilter(
      value,
    );
    setCityFilter("");
    resetSupplierChoice();
  }

  function chooseCity(
    value: string,
  ) {
    setCityFilter(
      value,
    );
    resetSupplierChoice();
  }

  function chooseSupplier(
    value: string,
  ) {
    setContractId("");
    setSupplierId(
      value,
    );

    setRateId(
      "",
    );

    const selected =
      filteredSuppliers.find(
        (item) =>
          item.id ===
          value,
      ) ??
      suppliers.find(
        (item) =>
          item.id ===
          value,
      );

    if (!selected) {
      setServiceId(
        "",
      );

      return;
    }

    setCurrency(
      selected.defaultCurrency ||
        "EUR",
    );

    const matchingServices =
      selected.services.filter(
        (service) =>
          (!category ||
            service.type ===
              category) &&
          (!countryFilter ||
            normalize(
              service.country ??
                selected.country,
            ) ===
              normalize(
                countryFilter,
              )) &&
          (!cityFilter ||
            normalize(
              service.city ??
                selected.city,
            ) ===
              normalize(
                cityFilter,
              )),
      );

    setServiceId(
      matchingServices.length ===
        1
        ? matchingServices[0].id
        : "",
    );
  }

  function chooseRate(
    value: string,
  ) {
    setRateId(
      value,
    );

    const selected =
      rates.find(
        (item) =>
          item.id ===
          value,
      );

    if (!selected) {
      return;
    }

    setCurrency(
      selected.currency,
    );

    setContractedAmount(
      selected.amount,
    );

    if (
      !approvedAmount
    ) {
      setApprovedAmount(
        selected.amount,
      );
    }

    if (
      selected.serviceId
    ) {
      setServiceId(
        selected.serviceId,
      );
    }
  }

  function handleInvoiceFile(
    file:
      | File
      | null,
  ) {
    setInvoiceDraft(null);
    setInvoiceAnalysisError("");
    if (!file) {
      setInvoiceFile(
        null,
      );
      return;
    }

    const mimeType = !file.type || file.type === "application/octet-stream"
      ? invoiceMimeTypeFromFilename(file.name)
      : file.type;
    if (!mimeType || !isInvoiceMimeType(mimeType)) {
      toast.error(
        "Only PDF, JPG, PNG and WEBP files are allowed.",
      );

      return;
    }

    if (
      file.size >
      MAX_FILE_SIZE
    ) {
      toast.error(
        "Supplier document file must be smaller than 10 MB.",
      );

      return;
    }

    setInvoiceFile(file.type === mimeType
      ? file
      : new File([file], file.name, { type: mimeType, lastModified: file.lastModified }));
  }

  async function prepareInvoiceDraft() {
    if (!invoiceFile || invoiceFile.size > MAX_INVOICE_DRAFT_BYTES || invoiceAnalyzing || registeringInvoiceSupplier) return;
    if (loading || !window.confirm(
      "Authorize sending this selected invoice to OpenAI for analysis? Confirm that the document is permitted for external AI processing."
    )) return;
    setInvoiceAnalyzing(true);
    setInvoiceDraft(null);
    setInvoiceAnalysisError("");
    try {
      const body = new FormData();
      body.set("file", invoiceFile);
      const response = await fetch("/api/admin/epoch-ai/finance/supplier-invoice-draft", {
        method: "POST",
        headers: { "X-Epoch-AI-Authorization": "confirmed" },
        cache: "no-store",
        body,
      });
      setInvoiceDraft(await readInvoiceDraftResponse(response));
    } catch (error) {
      setInvoiceAnalysisError(error instanceof Error ? error.message : "Unable to read the invoice.");
    } finally {
      setInvoiceAnalyzing(false);
    }
  }

  function fillInvoiceFields(form: HTMLFormElement | null) {
    if (!invoiceDraft || !form) return;
    const draft = invoiceDraft.draft;
    const invoiceNumber = draft.invoiceNumber?.trim();
    const title = [draft.supplierName?.trim(), invoiceNumber].filter(Boolean).join(" · ");
    for (const [name, value] of [["title", title], ["supplierInvoiceNumber", invoiceNumber]] as const) {
      const field = form.elements.namedItem(name);
      if (field instanceof HTMLInputElement && !field.value.trim() && value) field.value = value;
    }
    const documentDate = draft.invoiceDate?.split("-").reverse().join("/");
    const due = draft.dueDate?.split("-").reverse().join("/");
    if (documentDate) setInvoiceDate((value) => value || documentDate);
    if (due) setDueDate((value) => value || due);
    if (!supplierId && invoiceSupplierMatches.length === 1) {
      const match = invoiceSupplierMatches[0];
      const categories = [...new Set(match.services.map((service) => service.type))];
      if (filteredSuppliers.some((supplier) => supplier.id === match.id)) {
        chooseSupplier(match.id);
      } else if (!category && categories.length === 1 &&
        SERVICE_CATEGORY_OPTIONS.some(([value]) => value === categories[0])) {
        setCategory(categories[0]);
        chooseSupplier(match.id);
      }
    }
    if (draft.documentType) setDocumentType(draft.documentType);
    if (draft.currency) setCurrency(draft.currency);
    if (draft.invoiceTotal && draft.evidence?.trim()) setApprovedAmount((value) => value || draft.invoiceTotal || "");
    toast.success("Invoice details filled. Review the supplier, service and amounts before saving.");
  }

  function linkRegisteredInvoiceSupplier(record: RegisteredInvoiceSupplier, form: HTMLFormElement | null) {
    const service = record.services[0];
    setRegisteredSuppliers((current) => [...current, { ...record, contracts: [], rates: [] }]);
    fillInvoiceFields(form);
    chooseCategory(service.type);
    setSupplierId(record.id);
    setServiceId(service.id);
    setCurrency(invoiceDraft?.draft.currency ?? record.defaultCurrency);
  }

  async function submit(
    event:
      React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();

    if (loading || registeringInvoiceSupplier) {
      return;
    }

    if (contractCurrencyMismatch) {
      toast.error("The selected contract currency does not match the payable currency.");
      return;
    }

    if (
      invoiceFile &&
      !serviceId
    ) {
      toast.error(
        "Please select the supplier service so the invoice can be classified correctly in Accounting.",
      );

      return;
    }

    const parsedInvoiceDate =
      parseEuropeanDate(
        invoiceDate,
      );

    if (
      invoiceDate &&
      !parsedInvoiceDate
    ) {
      toast.error(
        "Invoice date must use DD/MM/YYYY format.",
      );

      return;
    }

    const parsedDueDate =
      parseEuropeanDate(
        dueDate,
      );

    if (
      dueDate &&
      !parsedDueDate
    ) {
      toast.error(
        "Due date must use DD/MM/YYYY format.",
      );

      return;
    }

    setLoading(
      true,
    );

    const form =
      new FormData(
        event.currentTarget,
      );

    form.set("contractId", contractId);

    form.set(
      "documentType",
      documentType,
    );

    form.set(
      "tourId",
      tourId,
    );

    form.set(
      "departureDateId",
      departureDateId,
    );

    form.set(
      "bookingId",
      bookingId,
    );

    form.set(
      "invoiceDate",
      parsedInvoiceDate ||
        "",
    );

    form.set(
      "dueDate",
      parsedDueDate ||
        "",
    );

    if (
      invoiceFile
    ) {
      form.set(
        "invoiceFile",
        invoiceFile,
      );
    }

    try {
      const response =
        await fetch(
          "/api/admin/supplier-payables",
          {
            method:
              "POST",
            body:
              form,
          },
        );

      const data =
        (await response
          .json()
          .catch(
            () =>
              null,
          )) as {
          error?: string;

          payable?: {
            id: string;
          };

          financeDocument?: {
            id: string;
          } | null;

          accounting?: {
            category?: string;
            subcategory?: string;
          };
        } | null;

      if (
        !response.ok ||
        !data?.payable
          ?.id
      ) {
        throw new Error(
          data?.error ||
            "Failed to create supplier payable.",
        );
      }

      toast.success(
        invoiceFile
          ? `Supplier payable created. Document added to Accounting${
              data.accounting?.subcategory
                ? ` / ${data.accounting.subcategory}`
                : ""
            }.`
          : "Supplier payable created successfully.",
      );

      router.push(
        `/admin/supplier-payables/${data.payable.id}`,
      );

      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof
          Error
          ? error.message
          : "Failed to create supplier payable.",
      );

      setLoading(
        false,
      );
    }
  }

  const showCountry =
    category ===
      "GUIDE" ||
    category ===
      "TOUR_MANAGER" ||
    category ===
      "TRANSPORT" ||
    category ===
      "DMC_SERVICE";

  const showCity =
    category !== "";

  return (
    <form
      onSubmit={
        submit
      }
      className="space-y-6 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6"
    >
      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
        <div className="flex items-start gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#8B0000] shadow-sm">
            <FileText className="h-5 w-5" />
          </div>

          <div>
            <h3 className="font-bold text-slate-950">
              Supplier Document
            </h3>

            <p className="mt-1 text-sm text-slate-500">
              Upload the supplier document once. It will automatically appear in Finance Documents
              and in the monthly Accounting package.
            </p>
          </div>
        </div>

        {!invoiceFile ? (
          <label className="mt-4 flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-slate-300 bg-white px-5 py-7 text-center transition hover:border-[#001F3F]/40 hover:bg-slate-50">
            <Upload className="h-6 w-6 text-slate-400" />

            <span className="mt-2 text-sm font-semibold text-slate-700">
              Select invoice or supporting document
            </span>

            <span className="mt-1 text-xs text-slate-500">
              PDF, JPG, PNG or WEBP - Maximum 10 MB
            </span>

            <input
              name="invoiceFile"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp"
              onChange={(
                event,
              ) =>
                handleInvoiceFile(
                  event
                    .target
                    .files?.[0] ??
                    null,
                )
              }
              className="sr-only"
            />
          </label>
        ) : (
          <div className="mt-4 flex items-center justify-between gap-4 rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex min-w-0 items-center gap-3">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-red-50 text-[#8B0000]">
                <FileText className="h-5 w-5" />
              </div>

              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-slate-900">
                  {
                    invoiceFile.name
                  }
                </p>

                <p className="mt-0.5 text-xs text-slate-500">
                  {(
                    invoiceFile.size /
                    1024 /
                    1024
                  ).toFixed(
                    2,
                  )}{" "}
                  MB
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const url = URL.createObjectURL(invoiceFile);
                  window.open(url, "_blank", "noopener,noreferrer");
                  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
                }}
                className="inline-flex h-9 items-center rounded-lg border border-slate-200 px-3 text-sm font-semibold text-[#001F3F] hover:bg-slate-50"
              >
                View Document
              </button>

              <button
                type="button"
                onClick={() => handleInvoiceFile(null)}
                disabled={invoiceAnalyzing || registeringInvoiceSupplier}
                className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 hover:bg-red-50 hover:text-[#8B0000]"
                title="Remove file"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
        {invoiceFile && invoiceFile.size > MAX_INVOICE_DRAFT_BYTES && (
          <p className="mt-3 text-xs text-slate-600">
            Choose a file up to 4 MB to read it with Epoch AI.
          </p>
        )}
        {invoiceFile && invoiceFile.size <= MAX_INVOICE_DRAFT_BYTES && (
          <div className="mt-4 space-y-3">
            <button
              type="button"
              onClick={prepareInvoiceDraft}
              disabled={invoiceAnalyzing || loading || registeringInvoiceSupplier}
              className="rounded-lg bg-[#001F3F] px-3 py-2 text-sm font-semibold text-white disabled:opacity-50"
            >
              {invoiceAnalyzing ? "Reading invoice…" : "Read invoice with Epoch AI"}
            </button>
            <p className="text-xs text-slate-600">This sends the selected invoice to the configured OpenAI service.</p>
            {invoiceAnalysisError && <p role="alert" className="text-sm text-red-700">{invoiceAnalysisError}</p>}
            {invoiceDraft && (
              <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3 text-sm text-slate-700">
                {invoiceDraft.draft.supplierName && <p><strong>Supplier on invoice</strong> {invoiceDraft.draft.supplierName}</p>}
                {invoiceDraft.draft.invoiceTotal && <p><strong>Invoice total</strong> {invoiceDraft.draft.invoiceTotal} {invoiceDraft.draft.currency}</p>}
                {invoiceDraft.draft.serviceDescription && <p>{invoiceDraft.draft.serviceDescription}</p>}
                {invoiceDraft.draft.evidence && <p><strong>Amount evidence</strong> {invoiceDraft.draft.evidence}</p>}
                {(!invoiceDraft.draft.invoiceNumber || !invoiceDraft.draft.invoiceDate || !invoiceDraft.draft.documentType ||
                  !invoiceDraft.draft.currency || !invoiceDraft.draft.invoiceTotal || !invoiceDraft.draft.evidence?.trim()) && (
                  <p className="font-medium text-amber-800">Some details need manual review. Check the number, date, document type, currency and total.</p>
                )}
                {invoiceDraft.possibleDuplicates.length > 0 && (
                  <p className="font-medium text-amber-800">
                    Possible duplicate. Review{" "}
                    {invoiceDraft.possibleDuplicates.map((payable, index) => (
                      <span key={payable.id}>
                        {index > 0 ? ", " : ""}
                        <a href={`/admin/supplier-payables/${payable.id}`} target="_blank" rel="noreferrer" className="underline">{payable.title}</a>
                      </span>
                    ))}
                  </p>
                )}
                {reviewAsOverhead && (
                  <div className="space-y-1 rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <p className="font-semibold text-amber-900">
                      {entryAdvice === "ADDITIONAL_EXPENSE"
                        ? `Suggested workflow: Additional Expenses · ${invoiceDraft.draft.purpose === "OFFICE_SOFTWARE" ? "Software / " : ""}Overhead`
                        : "Review this overhead document’s currency and document type before recording it"}
                    </p>
                    <p>Check for an existing expense or payable. Keep the invoice date and use the matched statement payment date for the Accounting report.</p>
                    <a className="font-semibold text-[#001F3F] underline" href="/admin/finance/expenses" target="_blank" rel="noreferrer">
                      Open Additional Expenses
                    </a>
                  </div>
                )}
                {entryAdvice === "SUPPLIER_PAYABLE" && (
                  <p className="font-medium text-slate-800">Suggested workflow: Supplier Payables. Verify the linked tour service.</p>
                )}
                {invoiceSupplierName && !supplierId && invoiceSupplierMatches.length === 0 && !reviewAsOverhead && (
                  <InvoiceSupplierRegistration
                    suggestedName={invoiceSupplierName}
                    suggestedService={invoiceDraft.draft.serviceDescription}
                    defaultCategory={category}
                    defaultCurrency={invoiceDraft.draft.currency ?? currency}
                    categories={SERVICE_CATEGORY_OPTIONS}
                    onRegistered={linkRegisteredInvoiceSupplier}
                    onBusy={setRegisteringInvoiceSupplier}
                    onRefresh={() => router.refresh()}
                  />
                )}
                <button
                  type="button"
                  onClick={(event) => fillInvoiceFields(event.currentTarget.form)}
                  className="rounded-lg border border-slate-200 px-3 py-2 font-semibold text-[#001F3F]"
                >
                  Fill invoice fields
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
        <div>
          <h2 className="text-lg font-bold text-slate-950">
            Supplier Selection
          </h2>

          <p className="mt-1 text-sm text-slate-500">
            Select the service category and location first. Preferred suppliers are listed first,
            followed by suppliers with the lower matching rate.
          </p>
        </div>

        <div className="mt-5 grid gap-4 md:grid-cols-2 xl:grid-cols-4">
          <FieldLabel label="Supplier category *">
            <select
              required
              value={
                category
              }
              onChange={(
                event,
              ) =>
                chooseCategory(
                  event
                    .target
                    .value,
                )
              }
              className="input"
            >
              <option value="">
                Select category...
              </option>

              {SERVICE_CATEGORY_OPTIONS.map(
                ([
                  value,
                  label,
                ]) => (
                  <option
                    key={
                      value
                    }
                    value={
                      value
                    }
                  >
                    {label}
                  </option>
                ),
              )}
            </select>
          </FieldLabel>

          {showCountry && (
            <FieldLabel label="Country">
              <select
                value={
                  countryFilter
                }
                onChange={(
                  event,
                ) =>
                  chooseCountry(
                    event
                      .target
                      .value,
                  )
                }
                className="input"
              >
                <option value="">
                  All countries
                </option>

                {countries.map(
                  (country) => (
                    <option
                      key={
                        country
                      }
                      value={
                        country
                      }
                    >
                      {country}
                    </option>
                  ),
                )}
              </select>
            </FieldLabel>
          )}

          {showCity && (
            <FieldLabel
              label={
                category ===
                "GUIDE"
                  ? "City / Region"
                  : "City / Operating area"
              }
            >
              <select
                value={
                  cityFilter
                }
                onChange={(
                  event,
                ) =>
                  chooseCity(
                    event
                      .target
                      .value,
                  )
                }
                className="input"
              >
                <option value="">
                  All locations
                </option>

                {cities.map(
                  (city) => (
                    <option
                      key={
                        city
                      }
                      value={
                        city
                      }
                    >
                      {city}
                    </option>
                  ),
                )}
              </select>
            </FieldLabel>
          )}

          <FieldLabel label="Supplier *">
            <select
              name="supplierId"
              required
              value={
                supplierId
              }
              onChange={(
                event,
              ) =>
                chooseSupplier(
                  event
                    .target
                    .value,
                )
              }
              disabled={
                !category
              }
              className="input"
            >
              <option value="">
                {!category
                  ? "Select category first..."
                  : filteredSuppliers.length ===
                      0
                    ? "No matching suppliers"
                    : "Select supplier..."}
              </option>

              {filteredSuppliers.map(
                (item) => {
                  const lowest =
                    lowestRateAmount(
                      item,
                      category,
                      countryFilter,
                      cityFilter,
                    );

                  return (
                    <option
                      key={
                        item.id
                      }
                      value={
                        item.id
                      }
                    >
                      {item.preferred
                        ? "★ "
                        : ""}
                      {item.name}
                      {Number.isFinite(
                        lowest,
                      )
                        ? ` · from ${lowest.toFixed(
                            2,
                          )}`
                        : ""}
                    </option>
                  );
                },
              )}
            </select>

            {supplier && supplier.services.length === 0 && (
              <p className="mt-1.5 text-xs text-amber-700">
                No active supplier services are registered. Verify that the selected
                category is correct. Uploading a supplier document currently requires
                a linked service for Accounting classification.
              </p>
            )}

            {supplier?.preferred && (
              <p className="mt-1.5 inline-flex items-center gap-1 text-xs font-semibold text-amber-700">
                <Star className="h-3.5 w-3.5 fill-current" />
                Preferred supplier
              </p>
            )}
          </FieldLabel>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          <FieldLabel label="Supplier service">
            <select
              name="serviceId"
              value={
                serviceId
              }
              onChange={(
                event,
              ) => {
                setServiceId(
                  event
                    .target
                    .value,
                );

                setRateId(
                  "",
                );
              }}
              disabled={
                !supplierId
              }
              className="input"
            >
              <option value="">
                {supplierId
                  ? services.length >
                    0
                    ? "Select service..."
                    : "No matching active service"
                  : "Select supplier first..."}
              </option>

              {services.map(
                (
                  service,
                ) => (
                  <option
                    key={
                      service.id
                    }
                    value={
                      service.id
                    }
                  >
                    {serviceTypeLabel(
                      service.type,
                    )}
                    {" - "}
                    {service.name}
                    {service.city
                      ? ` · ${service.city}`
                      : ""}
                    {service.country
                      ? `, ${service.country}`
                      : ""}
                  </option>
                ),
              )}
            </select>

            {supplierId &&
              services.length ===
                0 && (
                <p className="mt-1.5 text-xs text-amber-700">
                  This supplier has no active service matching the selected category/location.
                </p>
              )}

            {selectedService && (
              <p className="mt-1.5 text-xs text-slate-500">
                Accounting classification will be based on{" "}
                <span className="font-semibold text-slate-700">
                  {serviceTypeLabel(
                    selectedService.type,
                  )}
                </span>
                .
              </p>
            )}
          </FieldLabel>

          <FieldLabel label="Supplier rate">
            <select
              name="rateId"
              value={
                rateId
              }
              onChange={(
                event,
              ) =>
                chooseRate(
                  event
                    .target
                    .value,
                )
              }
              disabled={
                !supplierId
              }
              className="input"
            >
              <option value="">
                {supplierId
                  ? rates.length >
                    0
                    ? "Select contracted rate..."
                    : "No active rates"
                  : "Select supplier first..."}
              </option>

              {rates.map(
                (rate) => (
                  <option
                    key={
                      rate.id
                    }
                    value={
                      rate.id
                    }
                  >
                    {rate.name}
                    {" · "}
                    {rate.currency}
                    {" "}
                    {Number(
                      rate.amount,
                    ).toFixed(
                      2,
                    )}
                    {" · "}
                    {rateUnitLabel(
                      rate.unit,
                    )}
                  </option>
                ),
              )}
            </select>

            {rates.length >
              1 && (
              <p className="mt-1.5 text-xs text-slate-500">
                Rates are listed from lower to higher base rate.
              </p>
            )}
          </FieldLabel>

          <FieldLabel label="Currency *">
            <input
              name="currency"
              required
              value={
                currency
              }
              onChange={(
                event,
              ) =>
                setCurrency(
                  event.target.value.toUpperCase(),
                )
              }
              maxLength={
                3
              }
              className="input"
            />
          </FieldLabel>
        </div>

        {supplier && (
          <div className="mt-4 rounded-xl border border-slate-200 bg-white p-4">
            <FieldLabel label="Supplier contract (optional)">
              <select
                name="contractId"
                value={contractId}
                onChange={(event) => setContractId(event.target.value)}
                className="input"
              >
                <option value="">Not linked to a contract</option>
                {supplier.contracts.map((contract) => (
                  <option key={contract.id} value={contract.id}>
                    {contract.title} · v{contract.version}
                    {contract.reference ? ` · ${contract.reference}` : ""}
                    {contract.currency ? ` · ${contract.currency}` : ""}
                  </option>
                ))}
              </select>
            </FieldLabel>

            {supplier.contracts.length === 0 && (
              <p className="mt-2 text-xs text-slate-500">
                No active supplier contracts. You can create a payable without a contract.
              </p>
            )}

            {contractCurrencyMismatch && (
              <p className="mt-2 text-sm font-semibold text-red-700" role="alert">
                Contract currency ({selectedContract?.currency}) does not match payable currency ({currency}).
                Please correct the currency or select another contract.
              </p>
            )}

            {selectedContract && (
              <div className="mt-3 rounded-lg bg-slate-50 p-3">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                  Contract payment schedule — reference only
                </p>
                {selectedContract.paymentSchedule.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">No installments recorded.</p>
                ) : (
                  <div className="mt-2 space-y-2">
                    {selectedContract.paymentSchedule.map((installment) => (
                      <div key={installment.id} className="flex flex-wrap justify-between gap-2 border-b border-slate-200 pb-2 text-sm last:border-b-0 last:pb-0">
                        <span className="font-medium text-slate-800">{installment.label}</span>
                        <span className="text-slate-600">
                          {installment.amount !== null
                            ? `${selectedContract.currency || currency} ${Number(installment.amount).toFixed(2)}`
                            : installment.percent !== null
                              ? `${installment.percent}%`
                              : "Amount not specified"}
                          {installment.dueDate ? ` · Due ${europeanDateFromIso(installment.dueDate)}` : ""}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                <p className="mt-2 text-xs text-slate-500">
                  Linking a payable does not allocate its amount to an installment or record a payment.
                </p>
              </div>
            )}
          </div>
        )}

        {selectedRate && (
          <RateReference
            category={
              category
            }
            rate={
              selectedRate
            }
          />
        )}

        {category ===
          "GUIDE" && (
          <p className="mt-4 text-xs text-slate-500">
            Guide filtering currently uses country and city/region. A dedicated guide-language field
            is not yet stored in Supplier Service/Rate data, so language filtering should be added
            later rather than inferred from notes.
          </p>
        )}
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <FieldLabel label="Agency / Parish / Group">
          <input
            name="agencyGroupName"
            placeholder="e.g. GLORY TOURS / JOSSIE or St. Mary's Parish"
            className="input"
          />
        </FieldLabel>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-slate-50/70 p-5">
        <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <FieldLabel label="Supplier document type *">
            <select
              name="documentType"
              value={documentType}
              onChange={(event) => {
                const next = event.target.value as SupplierDocumentType;
                setDocumentType(next);
                if (next === "CREDIT_NOTE") {
                  setCreditAmount(approvedAmount || "0");
                }
              }}
              className="input"
              required
            >
              {DOCUMENT_TYPE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </FieldLabel>

          <div className="rounded-xl bg-white p-4 text-sm text-slate-600 shadow-sm">
            <p className="font-semibold text-slate-900">
              {DOCUMENT_TYPE_OPTIONS.find((item) => item.value === documentType)?.label}
            </p>
            <p className="mt-1">
              {DOCUMENT_TYPE_OPTIONS.find((item) => item.value === documentType)?.help}
            </p>
            <p className="mt-2 text-xs text-slate-500">
              Epoch will assign the internal supplier-payable reference automatically after saving.
            </p>
          </div>
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <FieldLabel label="Contracted amount">
          <input
            name="contractedAmount"
            type="number"
            min="0"
            step="0.01"
            value={
              contractedAmount
            }
            onChange={(
              event,
            ) =>
              setContractedAmount(
                event
                  .target
                  .value,
              )
            }
            className="input"
          />
        </FieldLabel>

        <FieldLabel
          label={
            documentType === "CREDIT_NOTE"
              ? "Credit note amount *"
              : "Approved amount *"
          }
        >
          <input
            name="approvedAmount"
            type="number"
            min="0.01"
            step="0.01"
            required
            value={
              approvedAmount
            }
            onChange={(event) => {
              setApprovedAmount(event.target.value);
              if (documentType === "CREDIT_NOTE") {
                setCreditAmount(event.target.value || "0");
              }
            }}
            className="input"
          />
        </FieldLabel>

        <FieldLabel label="Credit / reduction">
          <input
            name="creditAmount"
            type="number"
            min="0"
            step="0.01"
            value={
              documentType === "CREDIT_NOTE"
                ? approvedAmount || "0"
                : creditAmount
            }
            onChange={(event) =>
              setCreditAmount(event.target.value)
            }
            disabled={documentType === "CREDIT_NOTE"}
            className="input disabled:bg-slate-100"
          />
        </FieldLabel>
      </div>

      <div className="rounded-xl bg-slate-50 p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
          Initial balance after credit
        </p>

        <p className="mt-1 text-2xl font-bold text-[#001F3F]">
          {currency}{" "}
          {balancePreview.toFixed(
            2,
          )}
        </p>

        <p className="mt-1 text-xs text-slate-500">
          Payments recorded later will reduce this balance without creating another supplier cost.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <FieldLabel label="Payable title *">
          <input
            name="title"
            required
            placeholder="e.g. Rome Hotel - May 2027 group"
            className="input"
          />
        </FieldLabel>

        <FieldLabel label="Supplier document number">
          <input
            name="supplierInvoiceNumber"
            className="input"
          />
        </FieldLabel>

        <FieldLabel label="Supplier reference (optional)">
          <input
            name="supplierReference"
            placeholder="Reservation / confirmation / order reference"
            className="input"
          />
        </FieldLabel>

        <FieldLabel label="Document date">
          <EuropeanDateInput
            value={
              invoiceDate
            }
            onChange={
              setInvoiceDate
            }
          />
        </FieldLabel>

        <FieldLabel label="Due date">
          <EuropeanDateInput
            value={
              dueDate
            }
            onChange={
              setDueDate
            }
          />
        </FieldLabel>
      </div>

      <div className="grid gap-4 md:grid-cols-3">
        <FieldLabel label="Tour">
          <select
            name="tourId"
            value={
              tourId
            }
            onChange={(
              event,
            ) => {
              setTourId(
                event
                  .target
                  .value,
              );

              setDepartureDateId(
                "",
              );
            }}
            className="input"
          >
            <option value="">
              Not linked to a tour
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
              ),
            )}
          </select>
        </FieldLabel>

        <FieldLabel label="Departure">
          <select
            name="departureDateId"
            value={
              departureDateId
            }
            onChange={(
              event,
            ) =>
              setDepartureDateId(
                event
                  .target
                  .value,
              )
            }
            disabled={
              !tourId
            }
            className="input"
          >
            <option value="">
              Not linked to a departure
            </option>

            {selectedTour?.departureDates.map(
              (
                departure,
              ) => (
                <option
                  key={
                    departure.id
                  }
                  value={
                    departure.id
                  }
                >
                  {europeanDateFromIso(
                    departure.date,
                  )}
                </option>
              ),
            )}
          </select>
        </FieldLabel>

        <FieldLabel label="Booking">
          <select
            name="bookingId"
            value={
              bookingId
            }
            onChange={(
              event,
            ) =>
              setBookingId(
                event
                  .target
                  .value,
              )
            }
            className="input"
          >
            <option value="">
              Not linked to a booking
            </option>

            {bookings.map(
              (
                booking,
              ) => (
                <option
                  key={
                    booking.id
                  }
                  value={
                    booking.id
                  }
                >
                  {booking.bookingDisplayCode ||
                    booking.bookingReference}{" "}
                  -{" "}
                  {
                    booking.tourTitleSnapshot
                  }
                </option>
              ),
            )}
          </select>
        </FieldLabel>
      </div>

      <FieldLabel label="Description">
        <textarea
          name="description"
          rows={3}
          className="input py-2"
        />
      </FieldLabel>

      <FieldLabel label="Internal notes">
        <textarea
          name="internalNotes"
          rows={4}
          className="input py-2"
        />
      </FieldLabel>

      <div className="flex flex-wrap gap-3">
        <button
          type="submit"
          disabled={loading || registeringInvoiceSupplier}
          className="rounded-xl bg-[#8B0000] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#760000] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading
            ? "Creating..."
            : "Create Payable"}
        </button>

        <button
          type="submit"
          name="submitForApproval"
          value="true"
          disabled={loading || registeringInvoiceSupplier}
          className="rounded-xl bg-[#001F3F] px-5 py-2.5 text-sm font-semibold text-white transition hover:bg-[#002d59] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {loading
            ? "Creating..."
            : "Create & Submit for Approval"}
        </button>
      </div>

      <style jsx>{`
        .input {
          height: 44px;
          width: 100%;
          border-radius: 0.75rem;
          border: 1px solid rgb(226 232 240);
          background: white;
          padding-left: 0.75rem;
          padding-right: 0.75rem;
          font-size: 0.875rem;
          outline: none;
        }

        textarea.input {
          height: auto;
        }

        .input:focus {
          border-color: #001f3f;
        }

        .input:disabled {
          background: rgb(248 250 252);
          color: rgb(148 163 184);
        }
      `}</style>
    </form>
  );
}

function RateReference({
  category,
  rate,
}: {
  category: string;
  rate: Rate;
}) {
  const isHotel =
    category ===
    "ACCOMMODATION";

  const isRestaurant =
    category ===
    "MEAL";

  return (
    <div className="mt-5 rounded-xl border border-slate-200 bg-white p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Selected rate reference
          </p>

          <p className="mt-1 font-semibold text-slate-950">
            {rate.name}
          </p>

          <p className="mt-1 text-xs text-slate-500">
            Valid {europeanDateFromIso(rate.validFrom)} - {europeanDateFromIso(rate.validTo)}
          </p>
        </div>

        <div className="text-right">
          <p className="font-bold text-[#001F3F]">
            {moneyValue(
              rate.amount,
              rate.currency,
            )}
          </p>

          <p className="text-xs text-slate-500">
            {rateUnitLabel(
              rate.unit,
            )}
          </p>
        </div>
      </div>

      {(isHotel ||
        isRestaurant) && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {isHotel && (
            <>
              <ReferenceItem
                label="Meal basis"
                value={
                  rate.mealBasis ||
                  "—"
                }
              />

              <ReferenceItem
                label="Dinner"
                value={
                  rate.dinnerIncluded ===
                  true
                    ? "Included"
                    : rate.dinnerAmount
                      ? `${moneyValue(
                          rate.dinnerAmount,
                          rate.currency,
                        )} / ${rate.dinnerUnit ? rateUnitLabel(rate.dinnerUnit) : "unit"}`
                      : "Not included / no supplement stored"
                }
              />

              <ReferenceItem
                label="City tax"
                value={
                  rate.cityTaxIncluded
                    ? "Included"
                    : rate.cityTaxAmount
                      ? `${moneyValue(
                          rate.cityTaxAmount,
                          rate.cityTaxCurrency ||
                            rate.currency,
                        )} / ${rate.cityTaxUnit ? rateUnitLabel(rate.cityTaxUnit) : "unit"}`
                      : "No additional amount stored"
                }
              />

              <ReferenceItem
                label="Porterage"
                value={
                  rate.porterageIncluded ===
                  true
                    ? "Included"
                    : rate.porterageAvailable ===
                        false
                      ? "Not available"
                      : rate.porterageAmount
                        ? `${moneyValue(
                            rate.porterageAmount,
                            rate.currency,
                          )} / ${rate.porterageUnit ? rateUnitLabel(rate.porterageUnit) : "unit"}`
                        : "Not included / no amount stored"
                }
              />
            </>
          )}

          <ReferenceItem
            label="Drinks / beverage package"
            value={
              rate.beveragePackageIncluded ===
              true
                ? rate.beveragePackageDescription ||
                  "Included"
                : rate.beveragePackageAmount
                  ? `${moneyValue(
                      rate.beveragePackageAmount,
                      rate.currency,
                    )} / ${rate.beveragePackageUnit ? rateUnitLabel(rate.beveragePackageUnit) : "unit"}${
                      rate.beveragePackageDescription
                        ? ` · ${rate.beveragePackageDescription}`
                        : ""
                    }`
                  : rate.beveragePackageDescription ||
                    "No additional package stored"
            }
          />

          {isRestaurant && (
            <ReferenceItem
              label="Meal basis / description"
              value={
                rate.mealBasis ||
                rate.description ||
                "—"
              }
            />
          )}
        </div>
      )}

      {(rate.rateRestrictions ||
        rate.paymentTerms ||
        rate.cancellationTerms) && (
        <div className="mt-4 grid gap-3 md:grid-cols-3">
          {rate.rateRestrictions && (
            <ReferenceItem
              label="Restrictions"
              value={
                rate.rateRestrictions
              }
            />
          )}

          {rate.paymentTerms && (
            <ReferenceItem
              label="Payment terms"
              value={
                rate.paymentTerms
              }
            />
          )}

          {rate.cancellationTerms && (
            <ReferenceItem
              label="Cancellation"
              value={
                rate.cancellationTerms
              }
            />
          )}
        </div>
      )}

      <p className="mt-4 text-xs text-slate-500">
        This rate is a reference. The contracted and approved payable amounts remain editable so the
        actual supplier document can be recorded correctly.
      </p>
    </div>
  );
}

function ReferenceItem({
  label,
  value,
}: {
  label: string;
  value: string;
}) {
  return (
    <div className="rounded-lg bg-slate-50 p-3">
      <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </p>

      <p className="mt-1 text-sm font-medium text-slate-800">
        {value}
      </p>
    </div>
  );
}

function EuropeanDateInput({
  value,
  onChange,
}: {
  value: string;
  onChange: (
    value: string,
  ) => void;
}) {
  const pickerRef =
    useRef<HTMLInputElement>(
      null,
    );

  const isoValue =
    parseEuropeanDate(
      value,
    ) || "";

  function openCalendar() {
    const picker =
      pickerRef.current;

    if (!picker) {
      return;
    }

    if (
      typeof picker.showPicker ===
      "function"
    ) {
      picker.showPicker();
      return;
    }

    picker.click();
  }

  return (
    <div className="relative">
      <input
        type="text"
        inputMode="numeric"
        placeholder="DD/MM/YYYY"
        value={value}
        maxLength={10}
        onChange={(
          event,
        ) =>
          onChange(
            formatDateTyping(
              event
                .target
                .value,
            ),
          )
        }
        className="input pr-12"
      />

      <button
        type="button"
        onClick={
          openCalendar
        }
        className="absolute right-1.5 top-1/2 inline-flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-slate-500 transition hover:bg-slate-100 hover:text-[#001F3F]"
        title="Open calendar"
        aria-label="Open calendar"
      >
        <CalendarDays className="h-4 w-4" />
      </button>

      <input
        ref={
          pickerRef
        }
        type="date"
        tabIndex={-1}
        value={
          isoValue
        }
        onChange={(
          event,
        ) => {
          const value =
            event
              .target
              .value;

          if (!value) {
            onChange(
              "",
            );
            return;
          }

          const [
            year,
            month,
            day,
          ] =
            value.split(
              "-",
            );

          onChange(
            `${day}/${month}/${year}`,
          );
        }}
        className="pointer-events-none absolute h-0 w-0 opacity-0"
        aria-hidden="true"
      />
    </div>
  );
}

function FieldLabel({
  label,
  children,
}: {
  label: string;
  children:
    React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>

      {children}
    </label>
  );
}

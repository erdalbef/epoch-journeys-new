"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";
import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import SupplierDocumentReviewPanel from "./SupplierDocumentReviewPanel";

const candidateSchema = z.object({
  id: z.string().min(1),
  name: z.string(),
  legalName: z.string().nullable(),
  type: z.string(),
  status: z.string(),
  country: z.string().nullable(),
  city: z.string().nullable(),
  defaultCurrency: z.string(),
  completeness: z.object({
    legalName: z.boolean(),
    taxNumber: z.boolean(),
    address: z.boolean(),
    postalCode: z.boolean(),
    city: z.boolean(),
    country: z.boolean(),
    website: z.boolean(),
    email: z.boolean(),
    phone: z.boolean(),
    paymentTerms: z.boolean(),
    cancellationTerms: z.boolean(),
  }),
  registeredRateCount: z.number().int().nonnegative(),
  registeredContractCount: z.number().int().nonnegative(),
  commercialEvidenceCount: z.number().int().nonnegative(),
  linkedRecordCounts: z.object({
    hotelInquiries: z.number().int().nonnegative(),
    cashTransactions: z.number().int().nonnegative(),
    expenses: z.number().int().nonnegative(),
    documents: z.number().int().nonnegative(),
    massArrangements: z.number().int().nonnegative(),
    contacts: z.number().int().nonnegative(),
    payables: z.number().int().nonnegative(),
    services: z.number().int().nonnegative(),
  }),
});

const resultSchema = z.object({
  supplierName: z.string(),
  candidates: z.array(candidateSchema).max(10),
  truncated: z.boolean(),
  matchStatus: z.enum([
    "NO_MATCH",
    "SINGLE_CANDIDATE",
    "MULTIPLE_CANDIDATES",
  ]),
  searchScope: z.literal("EXACT_COMMERCIAL_OR_LEGAL_NAME"),
  identityVerified: z.literal(false),
  automaticAction: z.literal(false),
});

type SearchResult = z.infer<typeof resultSchema>;

const relationshipFields = [
  ["documents", "Finance documents"],
  ["payables", "Supplier payables"],
  ["expenses", "Expenses"],
  ["cashTransactions", "Cash transactions"],
  ["hotelInquiries", "Hotel inquiries"],
  ["services", "Supplier services"],
  ["contacts", "Supplier contacts"],
  ["massArrangements", "Mass arrangements"],
] as const;

const completenessFields = [
  ["legalName", "Legal company name"],
  ["taxNumber", "VAT / Tax number"],
  ["address", "Street address"],
  ["postalCode", "Postal code"],
  ["city", "City"],
  ["country", "Country"],
  ["website", "Website"],
  ["email", "Email"],
  ["phone", "Telephone"],
  ["paymentTerms", "Payment terms"],
  ["cancellationTerms", "Cancellation terms"],
] as const;

export default function SupplierCrmReviewPanel({
  supplierName,
}: {
  supplierName: string;
}) {
  const [result, setResult] = useState<SearchResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);

  const name = supplierName.trim();
  const validName = name.length > 0 && name.length <= 200;

  useEffect(() => {
    return () => {
      const request = activeRequest.current;
      activeRequest.current = null;
      request?.abort();
    };
  }, []);

  async function search() {
    if (!validName || activeRequest.current) return;

    const controller = new AbortController();
    activeRequest.current = controller;

    setBusy(true);
    setError("");
    setResult(null);

    const timeout = window.setTimeout(
      () => controller.abort(),
      20000,
    );

    try {
      const response = await fetch(
        "/api/admin/epoch-ai/finance/supplier-crm-search",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ supplierName: name }),
          cache: "no-store",
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "Search limit reached. Please try again later."
            : "Supplier CRM search failed. Please try again.",
        );
      }

      const parsed = resultSchema.safeParse(await response.json());

      if (!parsed.success || parsed.data.supplierName !== name) {
        throw new Error("Invalid supplier search response.");
      }

      if (activeRequest.current === controller &&
          !controller.signal.aborted) {
        setResult(parsed.data);
      }
    } catch (failure) {
      if (activeRequest.current === controller) {
        setError(
          controller.signal.aborted
            ? "Supplier search timed out. Please try again."
            : failure instanceof Error
              ? failure.message
              : "Supplier search failed.",
        );
      }
    } finally {
      window.clearTimeout(timeout);

      if (activeRequest.current === controller) {
        activeRequest.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <section className="space-y-3 rounded-lg border p-4 text-sm">
      <h3 className="text-base font-semibold">
        Intelligent Supplier CRM Review
      </h3>

      <p className="text-slate-600">
        Search existing commercial and legal company names.
        This search does not transmit documents to an AI provider
        or create or modify supplier records.
      </p>

      <div>
        Invoice supplier: <strong>{name || "Not provided"}</strong>
      </div>

      <button
        type="button"
        disabled={busy || !validName}
        onClick={search}
        className={actionButtonClass("review")}
      >
        {busy ? "Searching..." : "Search Supplier CRM"}
      </button>

      <div aria-live="polite">
        {error && (
          <p role="alert" className="text-red-700">
            {error}
          </p>
        )}

        {result && (
          <div className="space-y-3">
            <p className="font-semibold">
              {result.matchStatus === "NO_MATCH"
                ? "No exact supplier match found"
                : result.matchStatus === "SINGLE_CANDIDATE"
                  ? "Existing supplier candidate found"
                  : "Multiple supplier candidates found"}
            </p>

            {result.matchStatus === "NO_MATCH" && (
              <p className="text-amber-800">
                The supplier may be registered under another name.
                Review the CRM before proposing a new supplier.
                Invoice review may continue.
              </p>
            )}

            {result.truncated && (
              <p className="text-amber-800">
                More candidates exist. Only the first ten are shown.
              </p>
            )}

            {result.candidates.map((supplier) => (
              <div
                key={supplier.id}
                className="space-y-2 rounded-md border p-3"
              >
                <p className="font-semibold">{supplier.name}</p>
                <div>
                  Legal name: {supplier.legalName || "Not recorded"}
                </div>
                <div>Category: {supplier.type}</div>
                <div>CRM status: {supplier.status}</div>
                <div>
                  Location: {
                    [supplier.city, supplier.country]
                      .filter(Boolean).join(", ") || "Not recorded"
                  }
                </div>
                <div>Default currency: {supplier.defaultCurrency}</div>

                <div className="space-y-2 rounded-md border bg-slate-50 p-3">
                  <h4 className="font-semibold">
                    Supplier Information Completeness
                  </h4>

                  {completenessFields.map(([key, label]) => (
                    <div
                      key={key}
                      className="flex justify-between gap-3"
                    >
                      <span>{label}</span>
                      <span className={
                        supplier.completeness[key]
                          ? "text-green-700"
                          : "font-medium text-amber-800"
                      }>
                        {supplier.completeness[key]
                          ? "Recorded"
                          : "Missing"}
                      </span>
                    </div>
                  ))}

                  <div className="space-y-2 border-t pt-2">
                    <h4 className="font-semibold">
                      Existing Commercial Information
                    </h4>

                    <div>
                      Registered contracts:{" "}
                      <strong>{supplier.registeredContractCount}</strong>
                    </div>

                    <div>
                      Commercial evidence records:{" "}
                      <strong>{supplier.commercialEvidenceCount}</strong>
                    </div>

                    {supplier.registeredContractCount > 0 && (
                      <p className="text-green-700">
                        Existing contracts available for further review.
                      </p>
                    )}

                    {supplier.commercialEvidenceCount > 0 && (
                      <p className="text-green-700">
                        Existing commercial evidence available for further review.
                      </p>
                    )}

                    <p className="text-slate-600">
                      Counts represent linked CRM records only.
                      Document availability, contents and validity
                      have not been verified.
                    </p>
                  </div>

                  <div className="space-y-2 border-t pt-2">
                    <h4 className="font-semibold">
                      Linked Supplier Records
                    </h4>

                    {relationshipFields.map(([key, label]) => (
                      <div
                        key={key}
                        className="flex justify-between gap-3"
                      >
                        <span>{label}</span>
                        <strong>
                          {supplier.linkedRecordCounts[key]}
                        </strong>
                      </div>
                    ))}

                    <p className="text-slate-600">
                      Directly linked records only. Counts do not
                      represent separate financial obligations or
                      verify legal entity ownership.
                    </p>

                    <p className="font-medium text-amber-800">
                      Review all relationships before any supplier
                      consolidation. No automatic merge or deletion
                      is performed.
                    </p>
                  </div>

                  <div className="border-t pt-2">
                    Registered rates:{" "}
                    <strong>{supplier.registeredRateCount}</strong>
                  </div>

                  {supplier.registeredRateCount === 0 && (
                    <p className="text-amber-800">
                      No rate records registered for this supplier.
                    </p>
                  )}

                  <p className="text-slate-600">
                    Recorded information is not independently verified.
                    Rate counts do not establish current validity.
                    Missing information does not prevent invoice review.
                  </p>
                </div>

                {supplier.registeredContractCount > 0 && (
                  <SupplierDocumentReviewPanel
                    key={supplier.id}
                    supplierId={supplier.id}
                  />
                )}

                <a
                  href={`/admin/suppliers/${encodeURIComponent(supplier.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={actionButtonClass("review")}
                >
                  Review Supplier CRM Record
                </a>
              </div>
            ))}

            <p className="text-slate-600">
              Name matching does not independently verify supplier identity.
              No automatic selection or registration is performed.
            </p>
          </div>
        )}
      </div>
    </section>
  );
}

"use client";

import { actionButtonClass } from "@/components/shared/button/actionButtonStyles";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";
import SupplierAmendmentReviewPanel from "./SupplierAmendmentReviewPanel";
import SupplierLegalEntityHistoryPanel from "./SupplierLegalEntityHistoryPanel";
import SupplierLegalEntityReviewPanel from "./SupplierLegalEntityReviewPanel";
import { buildSupplierLegalEntityReview, isOperationalContactAmendmentField, operationalContactComparisons, summarizeContactComparisons } from "@/lib/epoch-ai/finance/supplierLegalEntityReview";
import { buildSupplierEnrichmentProposals } from "@/lib/epoch-ai/finance/buildSupplierEnrichmentProposals";

const kindSchema = z.enum([
  "CONTRACT",
  "QUOTATION",
  "PROFORMA_INVOICE",
  "INVOICE",
  "CREDIT_NOTE",
  "PAYMENT_RECEIPT",
  "UNKNOWN",
]);

const listSchema = z.object({
  supplierId: z.string(),
  contracts: z.array(z.object({
    id: z.string().min(1),
    title: z.string(),
    status: z.string(),
    version: z.number().int(),
    originalFileName: z.string().nullable(),
    fileSize: z.number().nullable(),
    hasStoredFile: z.boolean(),
  })).max(10),
  truncated: z.boolean(),
  contentsExamined: z.literal(false),
  automaticAction: z.literal(false),
});

const classificationSchema = z.object({
  registeredKind: z.literal("CONTRACT"),
  suggestedKind: kindSchema,
  detectedKinds: z.array(kindSchema).max(6),
  classificationStatus: z.enum([
    "CANDIDATE",
    "AMBIGUOUS",
    "NOT_ESTABLISHED",
  ]),
  registrationReview: z.enum([
    "POSSIBLE_MISMATCH",
    "CONSISTENT_CANDIDATE",
    "NOT_ESTABLISHED",
  ]),
  method: z.literal("LOCAL_HEADING_REVIEW"),
  administratorReviewRequired: z.literal(true),
  identityVerified: z.literal(false),
  paymentVerified: z.literal(false),
  automaticAction: z.literal(false),
});

const informationFieldSchema = z.enum([
  "legalName",
  "taxNumber",
  "address",
  "postalCode",
  "website",
  "email",
  "phone",
]);

const informationSchema = z.object({
  candidates: z.array(z.object({
    field: informationFieldSchema,
    value: z.string().min(2).max(180),
    attribution: z.enum([
      "SUPPLIER_LABEL",
      "UNASSIGNED",
    ]),
    sourceLine: z.number().int().min(1).max(250),
  })).max(35),

  customerFieldsExcluded: z.number().int().nonnegative(),
  candidateLimitReached: z.boolean(),
  previewLimited: z.boolean(),

  method: z.literal("LOCAL_LABEL_EXTRACTION"),
  supplierIdentityVerified: z.literal(false),
  taxRegistrationVerified: z.literal(false),
  administratorReviewRequired: z.literal(true),
  automaticAction: z.literal(false),
});

const informationLabels: Record<
  z.infer<typeof informationFieldSchema>,
  string
> = {
  legalName: "Legal company name",
  taxNumber: "VAT / Tax number",
  address: "Street address",
  postalCode: "Postal code",
  website: "Website",
  email: "Email",
  phone: "Telephone",
};

const crmComparisonSchema = z.object({
  comparisons: z.array(z.object({
    candidateIndex: z.number().int().min(0).max(34),
    field: informationFieldSchema,
    extractedValue: z.string().min(2).max(180),
    currentValue: z.string().nullable(),
    sourceLine: z.number().int().min(1).max(250),
    attribution: z.enum([
      "SUPPLIER_LABEL",
      "UNASSIGNED",
    ]),
    status: z.enum([
      "NOT_RECORDED",
      "TEXT_MATCH",
      "POSSIBLE_DISCREPANCY",
    ]),
    ownershipVerified: z.literal(false),
    administratorReviewRequired: z.literal(true),
    automaticAction: z.literal(false),
  })).max(35),

  summary: z.object({
    notRecorded: z.number().int().min(0).max(35),
    textMatches: z.number().int().min(0).max(35),
    possibleDiscrepancies: z.number().int().min(0).max(35),
  }),

  supplierIdentityVerified: z.literal(false),
  administratorReviewRequired: z.literal(true),
  automaticAction: z.literal(false),
});

const proposalReasonLabels = {
  MISSING_VALUE: "Proposed addition",
  POSSIBLE_CORRECTION: "Possible correction",
  MULTIPLE_CANDIDATES: "Conflicting values - manual resolution required",
} as const;

const verificationLabels: Record<string, string> = {
  LEGAL_IDENTITY: "Verify the legal invoicing entity independently.",
  TAX_REGISTRATION: "Verify the official tax registration.",
  ADDRESS_OWNERSHIP: "Verify that the address belongs to this supplier.",
  OFFICIAL_WEBSITE: "Verify the official website and its ownership.",
  CONTACT_OWNERSHIP_AND_PURPOSE: "Verify contact ownership and department or purpose.",
};

const comparisonLabels = {
  NOT_RECORDED: "Not recorded in CRM",
  TEXT_MATCH: "Text matches CRM",
  POSSIBLE_DISCREPANCY: "Possible CRM discrepancy",
} as const;

const supplierIdentityContextSchema = z.object({
  supplierName: z.string().min(1),
  supplierType: z.string().min(1),
  registeredLegalName: z.string().nullable(),
  hotelGroup: z.object({
    id: z.string().min(1),
    name: z.string().min(1),
  }).nullable(),
  source: z.literal("REGISTERED_SUPPLIER_CRM"),
  commercialAffiliationOnly: z.literal(true),
  legalIdentityVerified: z.literal(false),
  paymentBeneficiaryVerified: z.literal(false),
  administratorReviewRequired: z.literal(true),
  automaticAction: z.literal(false),
}).refine((data) =>
  data.supplierType === "HOTEL" || data.hotelGroup === null
);

const reviewSchema = z.object({
  supplierId: z.string(),
  contractId: z.string(),
  registeredKind: z.literal("CONTRACT"),
  externalAiUsed: z.literal(false),
  automaticAction: z.literal(false),
  administratorReviewRequired: z.literal(true),
  reviewStatus: z.enum([
    "CLASSIFICATION_PREVIEW",
    "UNSUPPORTED_FORMAT",
    "SIZE_LIMIT",
    "UNREADABLE",
  ]),
  classification: classificationSchema.nullable(),
  supplierInformation: informationSchema.nullable(),
  crmComparison: crmComparisonSchema.nullable(),
  supplierIdentityContext: supplierIdentityContextSchema.nullable(),
}).refine((data) => {
  const information = data.supplierInformation;
  const comparison = data.crmComparison;

  if (
    (data.reviewStatus === "CLASSIFICATION_PREVIEW")
      !== Boolean(data.supplierIdentityContext)
  ) return false;

  if (!information || !comparison) {
    return information === null && comparison === null
      && data.reviewStatus !== "CLASSIFICATION_PREVIEW";
  }

  if (data.reviewStatus !== "CLASSIFICATION_PREVIEW") {
    return false;
  }

  if (
    information.candidates.length !==
    comparison.comparisons.length
  ) return false;

  const consistent = comparison.comparisons.every(
    (row, index) => {
      const candidate = information.candidates[index];

      return (
        row.candidateIndex === index &&
        row.field === candidate.field &&
        row.extractedValue === candidate.value &&
        row.sourceLine === candidate.sourceLine &&
        row.attribution === candidate.attribution
      );
    },
  );

  return consistent &&
    comparison.summary.notRecorded ===
      comparison.comparisons.filter(
        (row) => row.status === "NOT_RECORDED",
      ).length &&
    comparison.summary.textMatches ===
      comparison.comparisons.filter(
        (row) => row.status === "TEXT_MATCH",
      ).length &&
    comparison.summary.possibleDiscrepancies ===
      comparison.comparisons.filter(
        (row) => row.status === "POSSIBLE_DISCREPANCY",
      ).length;
});

type DocumentList = z.infer<typeof listSchema>;
type DocumentReview = z.infer<typeof reviewSchema>;

const labels: Record<z.infer<typeof kindSchema>, string> = {
  CONTRACT: "Contract",
  QUOTATION: "Quotation",
  PROFORMA_INVOICE: "Proforma invoice",
  INVOICE: "Invoice",
  CREDIT_NOTE: "Credit note",
  PAYMENT_RECEIPT: "Payment receipt",
  UNKNOWN: "Not established",
};

export default function SupplierDocumentReviewPanel({ supplierId }: { supplierId: string }) {
  return <SupplierDocumentReviewInstance key={supplierId} supplierId={supplierId} />;
}

function SupplierDocumentReviewInstance({
  supplierId,
}: {
  supplierId: string;
}) {
  const [list, setList] = useState<DocumentList | null>(null);
  const [review, setReview] = useState<DocumentReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);

  const contactRows = review?.crmComparison
    ? operationalContactComparisons(review.crmComparison.comparisons) : [];
  const contactSummary = summarizeContactComparisons(contactRows);
  const enrichment = review?.crmComparison
    ? buildSupplierEnrichmentProposals(contactRows) : null;
  const legalEntityReview = review?.crmComparison
    ? buildSupplierLegalEntityReview(review.crmComparison.comparisons, review.classification) : null;

  useEffect(() => {
    return () => {
      const controller = activeRequest.current;
      activeRequest.current = null;
      controller?.abort();
    };
  }, []);

  async function run(
    action: "LIST" | "REVIEW",
    contractId?: string,
  ) {
    if (activeRequest.current) return;
    if (action === "REVIEW" && !contractId) return;

    const controller = new AbortController();
    activeRequest.current = controller;

    setBusy(true);
    setError("");
    setReview(null);

    if (action === "LIST") setList(null);

    const timeout = window.setTimeout(
      () => controller.abort(),
      45000,
    );

    try {
      const response = await fetch(
        "/api/admin/epoch-ai/finance/supplier-document-review",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(
            action === "LIST"
              ? { action, supplierId }
              : { action, supplierId, contractId },
          ),
          cache: "no-store",
          signal: controller.signal,
        },
      );

      if (!response.ok) {
        throw new Error(
          response.status === 429
            ? "Document review limit reached. Try again later."
            : "Document review could not be completed.",
        );
      }

      const data: unknown = await response.json();

      if (
        activeRequest.current !== controller ||
        controller.signal.aborted
      ) return;

      if (action === "LIST") {
        const parsed = listSchema.safeParse(data);

        if (
          !parsed.success ||
          parsed.data.supplierId !== supplierId
        ) {
          throw new Error("Invalid document list response.");
        }

        setList(parsed.data);
      } else {
        const parsed = reviewSchema.safeParse(data);

        if (
          !parsed.success ||
          parsed.data.supplierId !== supplierId ||
          parsed.data.contractId !== contractId ||
          (parsed.data.reviewStatus === "CLASSIFICATION_PREVIEW")
            !== Boolean(parsed.data.classification) ||
          (parsed.data.reviewStatus === "CLASSIFICATION_PREVIEW")
            !== Boolean(parsed.data.supplierInformation)
        ) {
          throw new Error("Invalid document review response.");
        }

        setReview(parsed.data);
      }
    } catch (failure) {
      if (activeRequest.current === controller) {
        setError(
          controller.signal.aborted
            ? "Document review timed out."
            : failure instanceof Error
              ? failure.message
              : "Document review failed.",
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
    <section className="space-y-3 rounded-md border p-3">
      <h4 className="font-semibold">
        Intelligent Document Review
      </h4>

      <p className="text-slate-600">
        Review documents registered as contracts using local
        text recognition. No external AI provider is used.
      </p>

      <SupplierLegalEntityHistoryPanel key={supplierId} supplierId={supplierId} documents={(list?.contracts || []).filter(d=>d.hasStoredFile).map(d=>({id:d.id,label:d.originalFileName || d.title}))} />

      <button
        type="button"
        disabled={busy}
        onClick={() => run("LIST")}
        className={actionButtonClass("review")}
      >
        {busy ? "Processing..." : "Review Existing Documents"}
      </button>

      {error && (
        <p role="alert" className="text-red-700">
          {error}
        </p>
      )}

      <div aria-live="polite" className="space-y-3">
        {list && list.contracts.length === 0 && (
          <p>No registered contract records found.</p>
        )}

        {list?.truncated && (
          <p className="text-amber-800">
            Only the first ten contract records are shown.
          </p>
        )}

        {list?.contracts.map((document) => (
          <div
            key={document.id}
            className="space-y-2 rounded-md border bg-slate-50 p-3"
          >
            <p className="font-semibold">{document.title}</p>

            <div>
              Registered category: Contract
            </div>

            <div>
              Record status: {document.status}
              {" | "}Version: {document.version}
            </div>

            <div>
              File: {document.originalFileName || "Not recorded"}
            </div>

            {document.hasStoredFile ? (
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => run("REVIEW", document.id)}
                  className={actionButtonClass("review")}
                >
                  Analyze Document
                </button>

                <a
                  href={`/api/admin/suppliers/${encodeURIComponent(supplierId)}/contracts/${encodeURIComponent(document.id)}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={actionButtonClass("review")}
                >
                  Open Original
                </a>
              </div>
            ) : (
              <p className="text-amber-800">
                No original file registered.
              </p>
            )}

            {review?.contractId === document.id && (
              <div className="space-y-2 border-t pt-3">
                {review.classification ? (
                  <>
                    <div>
                      Suggested document type:{" "}
                      <strong>
                        {labels[review.classification.suggestedKind]}
                      </strong>
                    </div>

                    {review.classification.registrationReview
                      === "POSSIBLE_MISMATCH" && (
                      <p className="font-semibold text-amber-800">
                        Possible document classification mismatch.
                        Administrator review required.
                      </p>
                    )}

                    {review.classification.registrationReview
                      === "CONSISTENT_CANDIDATE" && (
                      <p className="text-green-700">
                        Detected heading is consistent with
                        the registered category.
                      </p>
                    )}

                    {review.classification.suggestedKind
                      === "UNKNOWN" && (
                      <p className="text-amber-800">
                        Document type could not be established.
                        Manual review is required.
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-amber-800">
                    {review.reviewStatus === "SIZE_LIMIT"
                      ? "Document exceeds the 4 MB analysis limit."
                      : review.reviewStatus === "UNSUPPORTED_FORMAT"
                        ? "This file format is not supported for local analysis."
                        : "Readable text could not be extracted. Manual review is required."}
                  </p>
                )}

                {review.supplierIdentityContext && (
                  <div className="space-y-3 rounded-md border bg-white p-3">
                    <h5 className="font-semibold">
                      Supplier Identity and Commercial Affiliation
                    </h5>

                    <div className="grid gap-3 text-sm md:grid-cols-2">
                      <div>
                        <p className="text-slate-600">
                          Registered supplier
                        </p>
                        <p className="font-semibold break-words">
                          {review.supplierIdentityContext.supplierName}
                        </p>
                      </div>

                      {review.supplierIdentityContext.supplierType === "HOTEL" && (
                        <div>
                          <p className="text-slate-600">
                            Registered Hotel Group / Chain
                          </p>
                          <p className="font-semibold break-words">
                            {review.supplierIdentityContext.hotelGroup?.name
                              || "No group assigned"}
                          </p>
                        </div>
                      )}

                      <div>
                        <p className="text-slate-600">
                          Legacy CRM legal name (unverified)
                        </p>
                        <p className="font-semibold break-words">
                          {review.supplierIdentityContext.registeredLegalName
                            ?.trim() || "Not recorded"}
                        </p>
                      </div>

                      <div>
                        <p className="text-slate-600">
                          Payment beneficiary
                        </p>
                        <p className="font-medium">
                          Not independently verified
                        </p>
                      </div>
                    </div>

                    <p className="text-xs text-slate-600">
                      Source: Existing Supplier CRM records.
                      Commercial affiliation does not establish
                      legal ownership or invoicing authority.
                    </p>

                    <p className="text-sm text-amber-800">
                      Legal identity and payment beneficiary require
                      separate verification. Legacy legal-name values are
                      not independently verified.
                    </p>
                  </div>
                )}

                {review.supplierInformation && (
                  <div className="space-y-3 rounded-md border bg-white p-3">
                    <h5 className="font-semibold">
                      Intelligent Supplier Information Extraction
                    </h5>

                    <p className="text-slate-600">
                      Source: {document.originalFileName || document.title}
                    </p>

                    {review.supplierInformation.candidates.length === 0 && (
                      <p className="text-amber-800">
                        No supported information labels detected.
                        Supplier information may still exist in the original.
                      </p>
                    )}

                    {legalEntityReview && (
                      <SupplierLegalEntityReviewPanel key={`${supplierId}:${document.id}`} supplierId={supplierId} contractId={document.id} review={legalEntityReview}
                        source={document.originalFileName || document.title}
                        limited={review.supplierInformation.previewLimited || review.supplierInformation.candidateLimitReached} />
                    )}

                    {review.crmComparison && (
                      <div className="space-y-2 rounded-md border bg-slate-50 p-3">
                        <h5 className="font-semibold">
                          Operational Contact CRM Audit
                        </h5>

                        <div className="grid grid-cols-3 gap-2 text-sm">
                          <div>
                            <p>Not recorded</p>
                            <p className="text-xl font-semibold text-amber-800">
                              {contactSummary.notRecorded}
                            </p>
                          </div>

                          <div>
                            <p>Text matches</p>
                            <p className="text-xl font-semibold">
                              {contactSummary.textMatches}
                            </p>
                          </div>

                          <div>
                            <p>Possible discrepancies</p>
                            <p className="text-xl font-semibold text-red-700">
                              {contactSummary.possibleDiscrepancies}
                            </p>
                          </div>
                        </div>

                        <p className="text-xs text-slate-600">
                          Counts refer to extracted candidates, not
                          independently verified supplier fields.
                        </p>
                      </div>
                    )}

                    {enrichment && (
                      <section className="space-y-3 rounded-md border border-blue-200 bg-blue-50 p-3">
                        <h5 className="font-semibold">
                          Proposed Operational Contact Improvements
                        </h5>

                        <p className="text-xs text-slate-600">
                          Review only. No supplier information will be saved
                          or automatically changed.
                        </p>

                        <div className="grid grid-cols-3 gap-2 text-sm">
                          <div>
                            <p>Missing values</p>
                            <p className="text-xl font-semibold text-amber-800">
                              {enrichment.summary.missingValues}
                            </p>
                          </div>

                          <div>
                            <p>Possible corrections</p>
                            <p className="text-xl font-semibold text-red-700">
                              {enrichment.summary.possibleCorrections}
                            </p>
                          </div>

                          <div>
                            <p>Conflicting fields</p>
                            <p className="text-xl font-semibold">
                              {enrichment.summary.conflictingFields}
                            </p>
                          </div>
                        </div>

                        {enrichment.proposals.length === 0 && (
                          <p className="text-sm text-slate-700">
                            No correction proposals based on the
                            extracted information.
                            Supplier completeness is not independently verified.
                          </p>
                        )}

                        {enrichment.proposals.map((proposal) => (
                          <details
                            key={proposal.field}
                            className="space-y-2 rounded-md border bg-white p-3"
                          >
                            <summary className="cursor-pointer font-medium">
                              {informationLabels[proposal.field]}
                              {" - "}
                              {proposalReasonLabels[proposal.reason]}
                            </summary>

                            <div className="space-y-2 text-sm">
                              <p className="font-medium">
                                Current CRM value
                              </p>

                              <p className="break-words">
                                {proposal.currentValue?.trim() || "Not recorded"}
                              </p>

                              {proposal.candidates.map((candidate) => (
                                <div
                                  key={candidate.candidateIndex}
                                  className="space-y-1 rounded border bg-slate-50 p-2"
                                >
                                  <p className="font-medium">
                                    Document candidate
                                  </p>

                                  <p className="break-words">
                                    {candidate.value}
                                  </p>

                                  <p className="text-xs text-slate-600">
                                    Source: {document.originalFileName || document.title}
                                    {" | "}Extracted text line: {candidate.sourceLine}
                                  </p>

                                  <p className="text-xs text-amber-800">
                                    {candidate.attribution === "SUPPLIER_LABEL"
                                      ? "Supplier-labelled candidate; ownership not verified."
                                      : "Unassigned candidate; ownership not established."}
                                  </p>
                                </div>
                              ))}

                              <p className="text-amber-800">
                                {verificationLabels[proposal.verificationPolicy]
                                  || "Independent verification required."}
                              </p>

                              <p className="text-xs text-slate-600">
                                Original document review and administrator
                                approval required before any future update.
                              </p>
                            </div>
                          </details>
                        ))}

                        <p className="text-xs text-slate-600">
                          Counts represent distinct proposed CRM fields,
                          not independently verified supplier information.
                          Legal identity, tax, document addresses, Hotel Group affiliations
                          and banking details are excluded from operational contact amendments.
                        </p>
                      </section>
                    )}

                    {review.supplierId === supplierId && review.contractId === document.id && (
                      <SupplierAmendmentReviewPanel
                        key={`${supplierId}:${document.id}`}
                        supplierId={supplierId}
                        contractId={document.id}
                      />
                    )}

                    {review.supplierInformation.candidates.map((candidate, index) => isOperationalContactAmendmentField(candidate.field) ? (
                      <div
                        key={`${candidate.field}-${candidate.sourceLine}-${index}`}
                        className="space-y-1 rounded border p-2"
                      >
                        <div className="font-medium">
                          {informationLabels[candidate.field]}
                        </div>

                        <div className="break-all">
                          {candidate.value}
                        </div>

                        {review.crmComparison?.comparisons[index] && (
                          <div className="space-y-1 rounded bg-slate-50 p-2 text-sm">
                            <p className="font-medium">
                              Current CRM value
                            </p>

                            <p className="break-all">
                              {review.crmComparison.comparisons[index]
                                .currentValue?.trim()
                                || "Not recorded"}
                            </p>

                            <p className={
                              review.crmComparison.comparisons[index]
                                .status === "POSSIBLE_DISCREPANCY"
                                ? "font-medium text-red-700"
                                : "font-medium text-slate-700"
                            }>
                              {comparisonLabels[
                                review.crmComparison.comparisons[index].status
                              ]}
                            </p>
                          </div>
                        )}

                        <p className="text-xs text-slate-600">
                          Extracted text line: {candidate.sourceLine}
                        </p>

                        <p className="text-amber-800">
                          {candidate.attribution === "SUPPLIER_LABEL"
                            ? "Supplier-labelled candidate. Verify ownership."
                            : "Ownership not established. May belong to the customer or another party."}
                        </p>
                      </div>
                    ) : null)}

                    <p>
                      Customer-labelled fields excluded:{" "}
                      {review.supplierInformation.customerFieldsExcluded}
                    </p>

                    {(review.supplierInformation.previewLimited ||
                      review.supplierInformation.candidateLimitReached) && (
                      <p className="text-amber-800">
                        Extraction limits reached.
                        Additional information may exist.
                      </p>
                    )}

                    <p className="text-slate-600">
                      Extracted text line numbers refer to the local
                      text representation, not the original page numbers.
                      Supplier ownership and tax registration have not
                      been verified. No CRM changes have been made.
                    </p>
                  </div>
                )}

                <p className="text-slate-600">
                  Classification is a preliminary suggestion,
                  not independent verification of supplier
                  identity, contractual terms or payment.
                  No records have been changed.
                </p>
              </div>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}
"use client";

import { useEffect, useRef, useState } from "react";
import { z } from "zod";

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

export default function SupplierDocumentReviewPanel({
  supplierId,
}: {
  supplierId: string;
}) {
  const [list, setList] = useState<DocumentList | null>(null);
  const [review, setReview] = useState<DocumentReview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const activeRequest = useRef<AbortController | null>(null);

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
            !== Boolean(parsed.data.classification)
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

      <button
        type="button"
        disabled={busy}
        onClick={() => run("LIST")}
        className="rounded-md border bg-white px-3 py-2 font-medium disabled:opacity-50"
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
                  className="rounded-md border bg-white px-3 py-2 font-medium disabled:opacity-50"
                >
                  Analyze Document
                </button>

                <a
                  href={`/api/admin/suppliers/${encodeURIComponent(supplierId)}/contracts/${encodeURIComponent(document.id)}/file`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="text-blue-700 underline"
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
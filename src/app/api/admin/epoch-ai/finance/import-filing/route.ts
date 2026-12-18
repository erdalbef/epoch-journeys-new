import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import type { Prisma } from "@prisma/client";
import { getServerSession } from "next-auth";
import { NextResponse } from "next/server";
import { authOptions } from "@/lib/authOptions";
import { db } from "@/lib/db";
import { checkRateLimit } from "@/lib/rate-limit";
import { requireAdminApiAccess } from "@/lib/security/requireAdminApiAccess";
import { isTrustedEpochAiOrigin } from "@/lib/security/epochAiTrustedOrigin";
import { isRequestWithinLimit } from "@/lib/security/requestBodyLimit";
import {
  invoiceMimeTypeFromFilename,
  prepareInvoiceDocument,
  MAX_INVOICE_DRAFT_BYTES,
} from "@/lib/epoch-ai/finance/invoiceDocument";
import { saveFinanceFile, deleteFinanceFile, readFinanceFile } from "@/lib/storage/finansFileStorage";
import {
  filingScope,
  filingInput,
  filingApproval,
  filingPlan,
  keyRef,
  cents,
  lifetime,
  type FilingInput,
  type FilingPlan,
} from "@/lib/epoch-ai/finance/importFiling";
import { findExistingFinancialRecords } from "@/lib/epoch-ai/finance/existingFinancialRecords";

export const runtime = "nodejs";
export const maxDuration = 60;
type Tx = Prisma.TransactionClient;
type Stored = Awaited<ReturnType<typeof saveFinanceFile>>;
const reply = (value: object, status = 200) =>
  NextResponse.json(value, { status, headers: { "Cache-Control": "private, no-store" } });
class Hold extends Error {}
function guard(ok: unknown, message: string): asserts ok {
  if (!ok) throw new Hold(message);
}
const day = (d: Date) => d.toISOString().slice(0, 10);
const utc = (s: string) => new Date(s + "T12:00:00.000Z");
const digest = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const ref = (s: string | null) =>
  keyRef(
    (s || "")
      .normalize("NFKC")
      .replace(
        /^\s*(?:(?:final |supplier |tax )?invoice|ref(?:erence)?)\s*(?:no\.?|number|#|:)?\s+(?=\S)/i,
        "",
      ),
  );
const issue = "Review the existing records. No duplicate will be created.";
const stale = "The proposal expired or changed. Review again.";
function money(v: { toString(): string }) {
  return (cents(v.toString()) / 100).toFixed(2);
}
function sign(key: string, data: unknown) {
  return createHmac("sha256", key)
    .update(JSON.stringify([filingScope, data]))
    .digest("hex");
}

// The same bounded checks run again inside the serializable write transaction.
// Failure to cover the reference index is a hold, never a negative match.
async function inspect(tx: Tx, x: FilingInput, actor: string, secret: string, issued: number) {
  const user = await tx.user.findUnique({ where: { id: actor }, select: { role: true, status: true } });
  guard(user?.role === "ADMIN" && user.status === "ACTIVE", "Active administrator required.");
  guard(ref(x.invoiceNumber).length > 0, "Confirm the invoice number.");
  const found = await findExistingFinancialRecords({ invoiceNumber: x.invoiceNumber, sha256: x.sha256 }, tx);
  guard(
    !Object.values(found.truncated).some(Boolean) &&
      !found.sales.length &&
      !found.expenses.length &&
      found.payables.length <= 1,
    issue,
  );
  const same = await tx.financeDocument.findFirst({
    where: { OR: [{ fileSize: x.bytes }, { storedFileName: { contains: "sha256-" + x.sha256 } }] },
    select: { id: true },
  });
  const contract = await tx.supplierContract.findFirst({
    where: {
      OR: [
        { fileSize: x.bytes },
        { storedFileName: { contains: "sha256-" + x.sha256 } },
        { documentUrl: { not: null }, fileSize: null },
      ],
    },
    select: { id: true },
  });
  guard(
    !same && !contract,
    "A possible duplicate or incomplete file history needs manual review. Compare originals.",
  );
  const n = 5001;
  const records = await tx.supplierPayable.findMany({
    select: { id: true, supplierInvoiceNumber: true },
    take: n,
  });
  const matches = records.filter((r) => ref(r.supplierInvoiceNumber) === ref(x.invoiceNumber));
  guard(
    records.length < n &&
      matches.length === found.payables.length &&
      (!matches.length || matches[0].id === found.payables[0].id),
    issue,
  );
  const p = matches.length
    ? await tx.supplierPayable.findUnique({
        where: { id: matches[0].id },
        select: {
          id: true,
          supplierId: true,
          serviceId: true,
          supplierInvoiceNumber: true,
          internalReference: true,
          documentType: true,
          invoiceDate: true,
          dueDate: true,
          updatedAt: true,
          approvedAmount: true,
          currency: true,
          creditAmount: true,
          amountPaid: true,
          balance: true,
          approvalStatus: true,
          paymentStatus: true,
          cancelledAt: true,
          documentUrl: true,
          tourId: true,
          departureDateId: true,
          bookingId: true,
          payments: {
            select: {
              id: true,
              updatedAt: true,
              amount: true,
              currency: true,
              method: true,
              paymentDate: true,
              reference: true,
              bankAccountId: true,
              proofUrl: true,
              documents: { select: { id: true }, take: 1 },
            },
            orderBy: { id: "asc" },
            take: 51,
          },
        },
      })
    : null;
  guard(!matches.length || p, stale);
  if (p) {
    guard(
      !p.cancelledAt &&
        !["CANCELLED", "REJECTED"].includes(p.approvalStatus) &&
        p.paymentStatus !== "CANCELLED" &&
        p.documentType === "FINAL_INVOICE" &&
        p.invoiceDate &&
        p.supplierInvoiceNumber === x.invoiceNumber &&
        p.payments.length <= 50,
      "Review the existing payable and its status.",
    );
    const paid = p.payments.reduce((sum, v) => sum + cents(String(v.amount)), 0);
    guard(
      p.payments.every((v) => v.currency === p.currency) &&
        paid === cents(String(p.amountPaid)) &&
        paid + cents(String(p.balance)) + cents(String(p.creditAmount)) === cents(String(p.approvedAmount)),
      "Payment totals require review.",
    );
  }
  if (x.kind === "proof")
    guard(p, "No matching payable. Keep this proof for review. Do not create a payment from a file alone.");
  // A date suggested from a saved payable can only be used for that same
  // record. Recheck the association on preview and at commit time.
  if (x.kind === "invoice" && x.dateFromPayableId) {
    guard(
      p &&
        p.id === x.dateFromPayableId &&
        p.approvalStatus === "APPROVED" &&
        x.corrections.includes("invoiceDate"),
      stale,
    );
  }
  if (x.kind === "invoice" && p) {
    guard(
      p.invoiceDate &&
        day(p.invoiceDate) === x.date &&
        money(p.approvedAmount) === money(x.amount) &&
        p.currency === x.currency &&
        (!x.due || !p.dueDate || day(p.dueDate) === x.due),
      "The supplier invoice differs from this payable. Review dates, total and currency.",
    );
    guard(!p.documentUrl, "This payable already has a supplier file.");
  }
  const where =
    x.kind === "invoice"
      ? {
          OR: [
            { name: { equals: x.supplier, mode: "insensitive" as const } },
            { legalName: { equals: x.supplier, mode: "insensitive" as const } },
          ],
        }
      : { id: p!.supplierId };
  const suppliers = await tx.supplier.findMany({
    where,
    select: { id: true, name: true, legalName: true, status: true, updatedAt: true },
    take: 2,
  });
  const s = suppliers[0];
  guard(
    suppliers.length === 1 &&
      s.status === "ACTIVE" &&
      (!p || p.supplierId === s.id) &&
      !/novotel/i.test(s.name + " " + (s.legalName || "")),
    "Review the supplier identity, status or dispute.",
  );
  const services = await tx.supplierService.findMany({
    where: { supplierId: s.id, isActive: true, ...(p ? { id: p.serviceId ?? "" } : {}) },
    select: { id: true, type: true, name: true, updatedAt: true },
    take: 2,
  });
  guard(
    services.length === 1 && (!p || services[0].id === p.serviceId),
    "Select the correct service in Supplier Payables.",
  );
  const service = services[0];
  if (!p) {
    guard(
      x.kind === "invoice" &&
        ["OFFICE_SOFTWARE", "OTHER_OVERHEAD"].includes(x.purpose) &&
        service.type === "OTHER",
      "Review the service and any required contract in Supplier Payables.",
    );
    guard(!x.due || x.due >= x.date, "Review the due date before creating a draft.");
    const similar = await tx.supplierPayable.findFirst({
      where: {
        supplierId: s.id,
        currency: x.currency,
        approvedAmount: x.amount,
        invoiceDate: {
          gte:
            utc(x.date.slice(0, 7) + "-01")
              .toISOString()
              .slice(0, 10) + "T00:00:00.000Z",
          lt: new Date(Date.UTC(Number(x.date.slice(0, 4)), Number(x.date.slice(5, 7)), 1)),
        },
      },
      select: { id: true },
    });
    guard(!similar, "A similar payable exists for this supplier and month. Compare references.");
  }
  const docs = await tx.financeDocument.findMany({
    select: { referenceNumber: true, supplierPayableId: true, supplierPayablePaymentId: true, type: true },
    take: n,
  });
  const expenses = await tx.expense.findMany({
    where: { supplierInvoiceNumber: { not: null } },
    select: { supplierInvoiceNumber: true },
    take: n,
  });
  const sales = await tx.salesDocument.findMany({ select: { documentNumber: true }, take: n });
  guard(
    [docs, expenses, sales].every((rows) => rows.length < n) &&
      !expenses.some((e) => ref(e.supplierInvoiceNumber) === ref(x.invoiceNumber)) &&
      !sales.some((e) => ref(e.documentNumber) === ref(x.invoiceNumber)),
    issue,
  );
  const relevant = docs.filter(
    (d) => (p && d.supplierPayableId === p.id) || ref(d.referenceNumber) === ref(x.invoiceNumber),
  );
  guard(
    relevant.every(
      (d) =>
        p &&
        d.supplierPayableId === p.id &&
        ((d.type === "SUPPLIER_PAYMENT_PROOF" &&
          p.payments.some((t) => t.id === d.supplierPayablePaymentId)) ||
          (x.kind === "proof" && d.type === "SUPPLIER_INVOICE" && !d.supplierPayablePaymentId)),
    ),
    issue,
  );
  guard(
    found.documents.every((d) => !d.storedFingerprintTagMatches && p && d.supplierPayableId === p.id),
    issue,
  );
  const payments =
    x.kind === "proof"
      ? p!.payments.filter((t) => !x.paymentDate || day(t.paymentDate) === x.paymentDate)
      : [];
  const payment = payments[0];
  if (x.kind === "proof") {
    guard(
      p!.approvalStatus === "APPROVED" && payments.length === 1,
      payments.length > 1
        ? "Several payments found. Enter a unique payment date or review separately."
        : "No eligible recorded payment. Record the payment separately after approval.",
    );
    guard(
      !payment.proofUrl && !payment.documents.length && cents(String(payment.amount)) > 0,
      "This payment already has evidence or needs review. No proof was replaced.",
    );
  }
  const date = x.kind === "proof" ? day(payment.paymentDate) : x.date;
  const [year, month] = date.split("-").map(Number);
  const period = await tx.accountingPeriod.findUnique({
    where: { year_month: { year, month } },
    select: { id: true, status: true, updatedAt: true },
  });
  guard(period?.status === "OPEN", "The accounting month is missing or not open. Ask Admin to review it.");
  const action = x.kind === "proof" ? "proof" : p ? "original" : "draft";
  const proofIds = new Set(
    relevant.filter((d) => d.type === "SUPPLIER_PAYMENT_PROOF").map((d) => d.supplierPayablePaymentId),
  );
  const summary = {
    scope: filingScope,
    action,
    payableId: p?.id ?? null,
    reference: p?.internalReference || p?.id || "New draft",
    supplier: s.name,
    service: service.name,
    date,
    currency: p?.currency ?? (x.kind === "invoice" ? x.currency : ""),
    amount: p ? money(p.approvedAmount) : x.kind === "invoice" ? money(x.amount) : "",
    paymentCount: p?.payments.length ?? 0,
    coveredPayments: p?.payments.filter((t) => t.proofUrl?.trim() || proofIds.has(t.id)).length ?? 0,
    paymentStatus: p?.paymentStatus ?? "UNPAID",
    credit: p ? money(p.creditAmount) : "0.00",
    paid: p ? money(p.amountPaid) : "0.00",
    balance: p ? money(p.balance) : x.kind === "invoice" ? money(x.amount) : "",
    payment: payment
      ? {
          id: payment.id,
          date,
          amount: money(payment.amount),
          method: payment.method,
          reference: payment.reference || "",
        }
      : null,
    issued,
  };
  const seal = sign(secret, [actor, x, summary, p, s, service, period]);
  return { plan: filingPlan.parse({ ...summary, seal }), p, s, service, period, payment, year, month };
}
function verify(current: FilingPlan, expected: FilingPlan) {
  guard(
    expected.issued <= Date.now() &&
      Date.now() - expected.issued < lifetime &&
      timingSafeEqual(Buffer.from(current.seal, "hex"), Buffer.from(expected.seal, "hex")) &&
      JSON.stringify(current) === JSON.stringify(expected),
    stale,
  );
}
async function persist(
  tx: Tx,
  x: FilingInput,
  plan: FilingPlan,
  actor: string,
  secret: string,
  file: Stored,
) {
  const { plan: now, p, s, service, period, payment } = await inspect(tx, x, actor, secret, plan.issued);
  verify(now, plan);
  let target = p?.id;
  if (!target) {
    guard(x.kind === "invoice" && plan.action === "draft", stale);
    target = (
      await tx.supplierPayable.create({
        data: {
          supplierId: s.id,
          serviceId: service.id,
          createdById: actor,
          internalReference: "SP-" + x.date.slice(0, 4) + "-" + randomUUID().toUpperCase(),
          supplierNameSnapshot: s.name,
          serviceNameSnapshot: service.name,
          supplierInvoiceNumber: x.invoiceNumber,
          title: service.name,
          description: x.service || null,
          invoiceDate: utc(x.date),
          dueDate: x.due ? utc(x.due) : null,
          approvedAmount: x.amount,
          balance: x.amount,
          amountPaid: 0,
          creditAmount: 0,
          currency: x.currency,
          approvalStatus: "DRAFT",
          paymentStatus: "UNPAID",
          documentType: "FINAL_INVOICE",
        },
        select: { id: true },
      })
    ).id;
  }
  const proof = plan.action === "proof";
  const receipt = {
    scope: filingScope,
    actor,
    company: x.company,
    decision: plan.action,
    when: new Date().toISOString(),
    target,
    payment: payment?.id ?? null,
    original: x.sha256,
    confirmed: true,
    corrections: x.kind === "invoice" ? x.corrections : [],
    dateFromPayableId: x.kind === "invoice" ? x.dateFromPayableId : undefined,
    seal: plan.seal,
  };
  const doc = await tx.financeDocument.create({
    data: {
      type: proof ? "SUPPLIER_PAYMENT_PROOF" : "SUPPLIER_INVOICE",
      title: (proof ? "Payment proof" : "Final invoice") + " " + x.invoiceNumber + " - " + s.name,
      supplierId: s.id,
      supplierPayableId: target,
      supplierPayablePaymentId: payment?.id ?? null,
      bankAccountId: payment?.bankAccountId ?? null,
      bookingId: p?.bookingId ?? null,
      tourId: p?.tourId ?? null,
      departureDateId: p?.departureDateId ?? null,
      accountingPeriodId: period.id,
      accountingCategory: "EXPENSES_PURCHASES",
      accountingSubcategory:
        (service.type === "OTHER" ? "Other Supplier Costs" : service.type.replaceAll("_", " ")) +
        (proof ? " - Payment Proof" : ""),
      uploadedById: actor,
      documentDate: utc(plan.date),
      referenceNumber: x.invoiceNumber,
      notes: JSON.stringify(receipt),
      originalFileName: x.file,
      storedFileName: file.storedFileName,
      storagePath: file.storagePath,
      fileSize: x.bytes,
      mimeType: file.mimeType,
    },
    select: { id: true },
  });
  const linked = await tx.financeDocument.findFirst({
    where: {
      id: doc.id,
      supplierPayableId: target,
      supplierPayablePaymentId: payment?.id ?? null,
      accountingPeriodId: period.id,
      storagePath: file.storagePath,
      uploadedById: actor,
    },
    select: { id: true },
  });
  guard(linked?.id === doc.id, "Document verification failed.");
  return { action: plan.action, documentId: doc.id, payableId: target, sha256: x.sha256 };
}

export async function POST(request: Request) {
  let saved: Stored | undefined,
    started = false;
  try {
    const denied = await requireAdminApiAccess();
    if (denied) {
      denied.headers.set("Cache-Control", "private, no-store");
      return denied;
    }
    if (
      !isTrustedEpochAiOrigin(
        request.headers.get("origin"),
        process.env.NODE_ENV ?? "production",
        process.env.EPOCH_ALLOWED_ORIGINS,
      ) ||
      request.headers.get("sec-fetch-site") !== "same-origin"
    )
      return reply({ error: "Trusted origin required." }, 403);
    const session = await getServerSession(authOptions),
      actor = session?.user?.id;
    if (!actor || session?.user?.role !== "ADMIN") return reply({ error: "Administrator required." }, 403);
    const secret = process.env.NEXTAUTH_SECRET;
    if (!secret || secret.trim().length < 32) return reply({ error: "Filing unavailable." }, 503);
    const rate = checkRateLimit("epoch-import-filing:" + actor, 15, 600000);
    if (!rate.allowed) return reply({ error: "Please wait before another review." }, 429);
    const type = request.headers.get("content-type") || "";
    const preview = /^application\/json(?:;|$)/i.test(type);
    if (!preview && !/^multipart\/form-data;/i.test(type))
      return reply({ error: "Unsupported request." }, 415);
    if (!(await isRequestWithinLimit(request, preview ? 16384 : MAX_INVOICE_DRAFT_BYTES + 32768)))
      return reply({ error: "File or metadata too large." }, 413);
    if (preview) {
      const parsed = filingInput.safeParse(await request.json());
      if (!parsed.success)
        return reply(
          { error: "Check company, invoice number, supplier, document type, dates, currency and amount." },
          400,
        );
      const { plan } = await inspect(db, parsed.data, actor, secret, Date.now());
      return reply({ plan, writes: false });
    }
    if (request.headers.get("X-Epoch-Filing") !== filingScope)
      return reply({ error: "Explicit filing approval required." }, 403);
    const form = await request.formData(),
      field = form.get("approval"),
      file = form.get("file");
    guard(
      Array.from(form.keys()).length === 2 &&
        typeof field === "string" &&
        field.length <= 16384 &&
        file instanceof File,
      "Choose one original.",
    );
    const parsed = filingApproval.safeParse(JSON.parse(field));
    guard(parsed.success, "Invalid approval.");
    const { input: x, plan } = parsed.data;
    guard(plan.issued <= Date.now() && Date.now() - plan.issued < lifetime, stale);
    const mime = invoiceMimeTypeFromFilename(file.name);
    guard(
      mime &&
        x.file === file.name &&
        x.bytes === file.size &&
        (!file.type || file.type === "application/octet-stream" || file.type === mime),
      "File type or name changed.",
    );
    const b = Buffer.from(await file.arrayBuffer());
    guard(
      digest(b) === x.sha256 && prepareInvoiceDocument(x.file, mime, b),
      "The original file changed or has an invalid signature.",
    );
    const review = await inspect(db, x, actor, secret, plan.issued);
    verify(review.plan, plan);
    guard(
      process.env.VERCEL_OIDC_TOKEN?.trim() || process.env.BLOB_READ_WRITE_TOKEN?.trim(),
      "Private storage is unavailable.",
    );
    const ext = x.file.split(".").pop()!.toLowerCase();
    const fileName =
      (x.kind === "proof" ? "Payment-Proof" : "Supplier-Invoice") +
      "-" +
      review.plan.date +
      "-sha256-" +
      x.sha256 +
      "." +
      ext;
    saved = await saveFinanceFile({
      file: new File([new Uint8Array(b)], x.file, { type: mime }),
      year: review.year,
      month: review.month,
      safeFileName: fileName,
    });
    guard(
      /^https:\/\/(?:[A-Za-z0-9-]+\.)?private\.blob\.vercel-storage\.com\//i.test(saved.storagePath) &&
        !saved.localAbsolutePath &&
        saved.storedFileName.endsWith(fileName) &&
        saved.fileSize === x.bytes &&
        saved.originalFileName === x.file &&
        saved.mimeType === mime,
      "Private file could not be verified.",
    );
    const stored = saved;
    const readback = await readFinanceFile(stored.storagePath);
    guard(readback && digest(readback) === x.sha256, "Private readback failed.");
    started = true;
    const result = await db.$transaction((tx) => persist(tx, x, plan, actor, secret, stored), {
      isolationLevel: "Serializable",
      timeout: 20000,
      maxWait: 5000,
    });
    return reply(result, 201);
  } catch (e) {
    // Never delete an object after an uncertain commit. A controlled hold inside
    // the transaction is a known rollback. Other failures require reconciliation.
    // Prisma P2034 is a rolled back write conflict or deadlock.
    const conflict = started && e instanceof Error && "code" in e && e.code === "P2034";
    if (saved && (!started || e instanceof Hold || conflict)) {
      try {
        await deleteFinanceFile(saved.storagePath);
      } catch {
        return reply({ error: "Private file cleanup needs administrator review. Do not retry." }, 503);
      }
    }
    if (conflict)
      return reply(
        { error: "Another update conflicted with filing. Check Supplier Payables before reviewing again." },
        409,
      );
    if (e instanceof Hold) return reply({ error: e.message }, 409);
    if (e instanceof SyntaxError && !started) return reply({ error: "Invalid filing request." }, 400);
    return reply(
      {
        error:
          "Check Supplier Payables and Finance Documents before retrying. Filing could not be confirmed.",
      },
      503,
    );
  }
}

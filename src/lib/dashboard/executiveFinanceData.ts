import { db } from "@/lib/db";
import { summarizeBank, summarizeMetric } from "./executiveFinance";
import type { BankRow, MetricRow } from "./executiveFinance";

// All dashboard financial metrics use a single database-enforced read-only
// snapshot. Values describe records, not audited balances, revenue or cash flow.
export async function loadExecutiveFinance() {
  try {
    const snapshot = await db.$transaction(async (tx) => {
      await tx.$executeRaw`SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY`;
      const guard = await tx.$queryRaw<{ read_only: string; isolation: string }[]>
        `SELECT current_setting('transaction_read_only') AS read_only,
                 current_setting('transaction_isolation') AS isolation`;
      if (guard[0]?.read_only !== "on" || guard[0]?.isolation !== "repeatable read") {
        throw new Error("Read-only snapshot unavailable");
      }
      await tx.$executeRaw`SET LOCAL statement_timeout = '10000ms'`;
      const metrics = await tx.$queryRaw<MetricRow[]>`
        WITH monetary_records AS (
          SELECT 'received' AS metric, "currency", "amount"::numeric AS amount
          FROM "Payment" WHERE "status" = 'RECEIVED'
          UNION ALL
          SELECT 'unlinked', "currency", "amount"::numeric
          FROM "Payment" WHERE "status" = 'RECEIVED' AND "bookingId" IS NULL
          UNION ALL
          SELECT 'receiptsWithoutMarkedReconciliation', p."currency", p."amount"::numeric
          FROM "Payment" p WHERE p."status" = 'RECEIVED'
            AND NOT EXISTS (
              SELECT 1 FROM "BankTransaction" b
              WHERE b."paymentId" = p."id" AND b."currency" = p."currency"
                AND b."type" = 'CUSTOMER_RECEIPT' AND b."direction" = 'IN'
                AND b."status" = 'POSTED' AND b."reconciledAt" IS NOT NULL
            )
          UNION ALL
          SELECT 'confirmedBookingValue', "currency", "grossAmount"::numeric
          FROM "Booking" WHERE "status" = 'CONFIRMED'
          UNION ALL
          SELECT 'confirmedBookingBalance', "currency", "amountDue"::numeric
          FROM "Booking" WHERE "status" = 'CONFIRMED' AND "amountDue" > 0
          UNION ALL
          SELECT 'supplierBalance', "currency", "balance"::numeric
          FROM "SupplierPayable"
          WHERE "approvalStatus" = 'APPROVED' AND "paymentStatus" <> 'CANCELLED'
            AND "documentType" <> 'CREDIT_NOTE' AND "balance" > 0
          UNION ALL
          SELECT 'supplierOverdue', "currency", "balance"::numeric
          FROM "SupplierPayable"
          WHERE "approvalStatus" = 'APPROVED' AND "paymentStatus" = 'OVERDUE'
            AND "documentType" <> 'CREDIT_NOTE' AND "balance" > 0
          UNION ALL
          SELECT 'expensePending', "currency", "amount"::numeric
          FROM "Expense"
          WHERE "direction" = 'EXPENSE' AND "approvalStatus" = 'APPROVED'
            AND "paymentStatus" = 'PENDING'
          UNION ALL
          SELECT 'issuedInvoices', "currency", "totalAmount"::numeric
          FROM "SalesDocument" WHERE "type" = 'INVOICE'
            AND "status" IN ('ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID')
          UNION ALL
          SELECT 'invoiceRecordedPaid', "currency", "amountPaid"::numeric
          FROM "SalesDocument" WHERE "type" = 'INVOICE'
            AND "status" IN ('ISSUED', 'SENT', 'PARTIALLY_PAID', 'PAID')
        )
        SELECT metric,
          CASE WHEN "currency" ~ '^[A-Z]{3}$' THEN "currency" ELSE 'INVALID' END AS currency,
          COUNT(*)::text AS records, ROUND(SUM(amount), 2)::text AS amount
        FROM monetary_records
        GROUP BY 1, 2
        ORDER BY 1, 2
      `;
      // This matches the cash/bank report's opening + posted movements
      // (OPENING_BALANCE excluded). Never compare cross-currency movements.
      const bank = await tx.$queryRaw<BankRow[]>`
        SELECT a."currency",
          ROUND(a."openingBalance"::numeric, 2)::text AS opening,
          ROUND(a."currentBalance"::numeric, 2)::text AS stored,
          ROUND(COALESCE(SUM(t."amount") FILTER
            (WHERE t."currency" = a."currency" AND t."direction" = 'IN'), 0), 2)::text AS incoming,
          ROUND(COALESCE(SUM(t."amount") FILTER
            (WHERE t."currency" = a."currency" AND t."direction" = 'OUT'), 0), 2)::text AS outgoing,
          (COUNT(t."id") FILTER (WHERE t."currency" <> a."currency"))::text AS mismatch_count
        FROM "BankAccount" a
        LEFT JOIN "BankTransaction" t ON t."bankAccountId" = a."id"
          AND t."status" = 'POSTED' AND t."type" <> 'OPENING_BALANCE'
        WHERE a."isActive" = true
        GROUP BY a."id", a."currency", a."openingBalance", a."currentBalance"
      `;
      return { metrics, bank };
    }, { maxWait: 10000, timeout: 30000 });
    return {
      received: summarizeMetric(snapshot.metrics, "received"),
      unlinked: summarizeMetric(snapshot.metrics, "unlinked"),
      receiptsWithoutMarkedReconciliation: summarizeMetric(snapshot.metrics, "receiptsWithoutMarkedReconciliation"),
      confirmedBookingValue: summarizeMetric(snapshot.metrics, "confirmedBookingValue"),
      confirmedBookingBalance: summarizeMetric(snapshot.metrics, "confirmedBookingBalance"),
      supplierBalance: summarizeMetric(snapshot.metrics, "supplierBalance"),
      supplierOverdue: summarizeMetric(snapshot.metrics, "supplierOverdue"),
      expensePending: summarizeMetric(snapshot.metrics, "expensePending"),
      issuedInvoices: summarizeMetric(snapshot.metrics, "issuedInvoices"),
      invoiceRecordedPaid: summarizeMetric(snapshot.metrics, "invoiceRecordedPaid"),
      bank: summarizeBank(snapshot.bank),
    };
  } catch {
    // An unavailable query must never become a false zero or a fallback total.
    return null;
  }
}

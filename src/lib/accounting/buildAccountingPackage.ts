import {
  AccountingCategory,
  BankTransactionDirection,
  ExpensePaymentStatus,
  PaymentRecordStatus,
} from "@prisma/client";
import { ZipArchive } from "archiver";
import { existsSync } from "fs";
import path from "path";
import { PassThrough } from "stream";

import { PART_1_CATEGORIES, PART_2_CATEGORIES } from "./periodReadiness";
import {
  accountingMonthDates,
  accountingMonthDocumentFilter,
  matchedOutgoingStatementPayment,
  monthlyAdditionalExpenseFilter,
} from "./statementPaymentMonth";
import { db } from "@/lib/db";
import { readFinanceFile } from "@/lib/storage/finansFileStorage";

export type AccountingPackagePart = 1 | 2;

type BuildAccountingPackageOptions = {
  year: number;
  month: number;
  part: AccountingPackagePart;
  strict?: boolean;
};

export type AccountingPackageResult = {
  buffer: Buffer;
  fileName: string;
  documentCount: number;
  includedFileCount: number;
  missingFiles: string[];
  reconstructedStatements: string[];
};

const CATEGORY_FOLDER_NAMES: Record<
  AccountingCategory,
  string
> = {
  [AccountingCategory.BANK_STATEMENTS]:
    "01-Bank-Statements",

  [AccountingCategory.SALES_INCOME]:
    "02-Sales-Income",

  [AccountingCategory.EXPENSES_PURCHASES]:
    "03-Expenses-Purchases",

  [AccountingCategory.CASH]:
    "04-Cash",

  [AccountingCategory.EMPLOYEES_ACCOUNTABLE_PERSONS]:
    "05-Employees-Accountable-Persons",

  [AccountingCategory.OWNER_PERSONAL_PAYMENTS]:
    "06-Owner-Personal-Payments",

  [AccountingCategory.OTHER_DOCUMENTS]:
    "07-Other-Documents",

  [AccountingCategory.TRIP_GROUP_DOCUMENTATION]:
    "08-Trip-Group-Documentation",
};

function csvEscape(
  value:
    | string
    | number
    | null
    | undefined,
) {
  if (
    value === null ||
    value === undefined
  ) {
    return "";
  }

  const text =
    String(value);

  if (
    text.includes(",") ||
    text.includes('"') ||
    text.includes("\n")
  ) {
    return `"${text.replaceAll(
      '"',
      '""',
    )}"`;
  }

  return text;
}

function buildCsv(
  headers: string[],
  rows: Array<
    Array<
      | string
      | number
      | null
      | undefined
    >
  >,
) {
  return [
    headers
      .map(csvEscape)
      .join(","),

    ...rows.map(
      (row) =>
        row
          .map(csvEscape)
          .join(","),
    ),
  ].join("\n");
}

function safeArchiveFileName(
  fileName: string,
) {
  return fileName
    .replace(
      /[<>:"/\\|?*]/g,
      "-",
    )
    .replace(
      /\s+/g,
      " ",
    )
    .trim();
}

function safeStoredFileName(
  fileName: string,
) {
  return fileName
    .replace(
      /\s+/g,
      "-",
    )
    .replace(
      /[^a-zA-Z0-9._-]/g,
      "",
    );
}

function resolvePublicFile(
  storagePath: string,
) {
  const relativePath =
    storagePath.replace(
      /^\/+/,
      "",
    );

  const publicRoot =
    path.resolve(
      process.cwd(),
      "public",
    );

  const absolutePath =
    path.resolve(
      publicRoot,
      relativePath,
    );

  const relativeToPublic =
    path.relative(
      publicRoot,
      absolutePath,
    );

  if (
    relativeToPublic.startsWith(
      "..",
    ) ||
    path.isAbsolute(
      relativeToPublic,
    )
  ) {
    return null;
  }

  return absolutePath;
}

function getBankStatementPath(
  year: number,
  month: number,
  statementId: string,
  fileName: string,
) {
  const monthFolder =
    String(month).padStart(
      2,
      "0",
    );

  const storedFileName =
    safeStoredFileName(
      fileName,
    ) ||
    "bank-statement.csv";

  const financeIdPath =
    path.resolve(
      process.cwd(),
      "public",
      "uploads",
      "bank-statements",
      statementId,
      storedFileName,
    );

  if (
    existsSync(
      financeIdPath,
    )
  ) {
    return financeIdPath;
  }

  const financeFlatPath =
    path.resolve(
      process.cwd(),
      "public",
      "uploads",
      "bank-statements",
      storedFileName,
    );

  if (
    existsSync(
      financeFlatPath,
    )
  ) {
    return financeFlatPath;
  }

  const directAccountingPath =
    path.resolve(
      process.cwd(),
      "public",
      "uploads",
      "accounting",
      String(year),
      monthFolder,
      fileName,
    );

  if (
    existsSync(
      directAccountingPath,
    )
  ) {
    return directAccountingPath;
  }

  const legacyAccountingBankStatementPath =
    path.resolve(
      process.cwd(),
      "public",
      "uploads",
      "accounting",
      String(year),
      monthFolder,
      "bank-statements",
      fileName,
    );

  if (
    existsSync(
      legacyAccountingBankStatementPath,
    )
  ) {
    return legacyAccountingBankStatementPath;
  }

  return null;
}

function buildReconstructedStatementCsv(
  lines: Array<{
    transactionDate: Date;
    valueDate: Date | null;
    description: string | null;
    reference: string | null;
    amount: unknown;
    direction: BankTransactionDirection;
    balance: unknown;
  }>,
) {
  const rows = [
    [
      "Date",
      "Value Date",
      "Description",
      "Reference",
      "Debit",
      "Credit",
      "Balance",
    ].join(","),
  ];

  for (
    const line of
    lines
  ) {
    const amount =
      Number(
        line.amount,
      );

    const balance =
      line.balance === null
        ? ""
        : Number(
            line.balance,
          ).toFixed(2);

    rows.push(
      [
        line.transactionDate
          .toISOString()
          .slice(
            0,
            10,
          ),

        line.valueDate
          ? line.valueDate
              .toISOString()
              .slice(
                0,
                10,
              )
          : "",

        line.description ??
          "",

        line.reference ??
          "",

        line.direction ===
        BankTransactionDirection.OUT
          ? amount.toFixed(
              2,
            )
          : "",

        line.direction ===
        BankTransactionDirection.IN
          ? amount.toFixed(
              2,
            )
          : "",

        balance,
      ]
        .map(csvEscape)
        .join(","),
    );
  }

  return rows.join(
    "\n",
  );
}

function collectStream(
  stream: PassThrough,
): Promise<Buffer> {
  return new Promise(
    (
      resolve,
      reject,
    ) => {
      const chunks: Buffer[] =
        [];

      stream.on(
        "data",
        (
          chunk:
            | Buffer
            | Uint8Array,
        ) => {
          chunks.push(
            Buffer.isBuffer(
              chunk,
            )
              ? chunk
              : Buffer.from(
                  chunk,
                ),
          );
        },
      );

      stream.on(
        "end",
        () => {
          resolve(
            Buffer.concat(
              chunks,
            ),
          );
        },
      );

      stream.on(
        "error",
        reject,
      );
    },
  );
}

function getDocumentFinancialValue(
  document: {
    payment: {
      amount: unknown;
      currency: string;
    } | null;

    supplierPayablePayment: {
      amount: unknown;
      currency: string;
    } | null;

    supplierPayable: {
      approvedAmount: unknown;
      currency: string;
    } | null;

    salesDocument: {
      totalAmount: unknown;
      currency: string;
    } | null;
  },
) {
  /*
   * Customer receipt / advance.
   */
  if (
    document.payment
  ) {
    return {
      amount:
        Number(
          document.payment
            .amount,
        ).toFixed(2),

      currency:
        document.payment
          .currency,
    };
  }

  /*
   * Supplier payment proof.
   *
   * This is deliberately before
   * SupplierPayable because a payment
   * proof normally has BOTH relations.
   *
   * Example:
   * invoice = EUR 100
   * payment proof = EUR 40
   *
   * The index must display EUR 40.
   */
  if (
    document.supplierPayablePayment
  ) {
    return {
      amount:
        Number(
          document
            .supplierPayablePayment
            .amount,
        ).toFixed(2),

      currency:
        document
          .supplierPayablePayment
          .currency,
    };
  }

  /*
   * Supplier invoice.
   */
  if (
    document.supplierPayable
  ) {
    return {
      amount:
        Number(
          document
            .supplierPayable
            .approvedAmount,
        ).toFixed(2),

      currency:
        document
          .supplierPayable
          .currency,
    };
  }

  /*
   * Sales document.
   */
  if (
    document.salesDocument
  ) {
    return {
      amount:
        Number(
          document
            .salesDocument
            .totalAmount,
        ).toFixed(2),

      currency:
        document
          .salesDocument
          .currency,
    };
  }

  return {
    amount: "",
    currency: "",
  };
}

export async function buildAccountingPackage({
  year,
  month,
  part,
  strict = false,
}: BuildAccountingPackageOptions): Promise<AccountingPackageResult> {
  if (
    !Number.isInteger(
      year,
    ) ||
    year < 2000 ||
    year > 2100
  ) {
    throw new Error(
      "Invalid accounting year.",
    );
  }

  if (
    !Number.isInteger(
      month,
    ) ||
    month < 1 ||
    month > 12
  ) {
    throw new Error(
      "Invalid accounting month.",
    );
  }

  if (
    part !== 1 &&
    part !== 2
  ) {
    throw new Error(
      "Invalid accounting package part.",
    );
  }

  const dates = accountingMonthDates(year, month);
  const matchedPayment = matchedOutgoingStatementPayment(dates);

  // ========================================================
  // ACCOUNTING PERIOD
  // ========================================================

  const [period, monthDocuments, monthlyCustomerPayments, monthlyAdditionalExpenses, supplierPayments] =
    await Promise.all([
      db.accountingPeriod.findUnique({
        where: {
          year_month: {
            year,
            month,
          },
        },

        include: {
          bankStatements: {
            where: {
              currency:
                "EUR",
            },

            include: {
              bankAccount: {
                select: {
                  name:
                    true,
                },
              },

              lines: {
                orderBy: {
                  transactionDate:
                    "asc",
                },

                select: {
                  transactionDate:
                    true,

                  valueDate:
                    true,

                  description:
                    true,

                  reference:
                    true,

                  amount:
                    true,

                  direction:
                    true,

                  balance:
                    true,
                },
              },
            },

            orderBy: {
              statementDate:
                "asc",
            },
          },
        },
      }),

      db.financeDocument.findMany({
        where: accountingMonthDocumentFilter(year, month),
        include: {
          payment: { select: { amount: true, currency: true } },
          supplierPayablePayment: { select: { amount: true, currency: true } },
          supplierPayable: { select: { id: true, approvedAmount: true, currency: true } },
          salesDocument: { select: { totalAmount: true, currency: true } },
        },
        orderBy: [{ accountingCategory: "asc" }, { documentDate: "asc" }, { createdAt: "asc" }],
      }),
      db.payment.findMany({
        where: {
          currency: "EUR",
          status: PaymentRecordStatus.RECEIVED,
          paidAt: dates,
        },
        select: {
          id: true,
          paidAt: true,
          createdAt: true,
          amount: true,
          currency: true,
          reference: true,
          agencyGroupName: true,
          booking: {
            select: {
              agencyNameSnapshot: true,
              customerName: true,
              groupName: true,
              agentNameSnapshot: true,
              partnerCompany: { select: { name: true } },
              user: {
                select: {
                  fullName: true,
                  email: true,
                  travelAgency: true,
                },
              },
            },
          },
        },
        orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }],
      }),

      db.expense.findMany({
        where: monthlyAdditionalExpenseFilter(year, month),
        select: {
          id: true,
          expenseDate: true,
          paidAt: true,
          paymentSource: true,
          bankTransactions: {
            where: matchedPayment,
            select: { statementLine: { select: { transactionDate: true, amount: true } } },
          },
          vendorName: true,
          category: true,
          amount: true,
          currency: true,
          paymentStatus: true,
          taxAmount: true,
          paymentReference: true,
          description: true,
        },
        orderBy: [{ expenseDate: "asc" }, { createdAt: "asc" }],
      }),
      part === 1 ? db.bankStatementLine.findMany({
        where: {
          transactionDate: dates,
          matchStatus: "MATCHED",
          direction: "OUT",
          matchedBankTransaction: {
            is: { status: "POSTED", direction: "OUT", supplierPayablePaymentId: { not: null } },
          },
        },
        select: {
          transactionDate: true,
          amount: true,
          currency: true,
          reference: true,
          matchedBankTransaction: {
            select: {
              supplierPayablePayment: {
                select: {
                  payable: {
                    select: {
                      id: true,
                      supplierNameSnapshot: true,
                      supplierInvoiceNumber: true,
                      invoiceDate: true,
                      approvedAmount: true,
                      balance: true,
                      internalReference: true,
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ transactionDate: "asc" }, { id: "asc" }],
      }) : [],
    ]);

  if (!period) {
    throw new Error(
      "Accounting period not found.",
    );
  }

  const selectedCategories =
    part === 1
      ? PART_1_CATEGORIES
      : PART_2_CATEGORIES;

  /*
   * Dedicated BankStatement records are the canonical source for
   * monthly bank statements in Part 1.
   *
   * Older data can also contain a FinanceDocument copy of the same
   * statement. When the filenames match, exclude that FinanceDocument
   * from the ZIP so the accountant receives the statement only once.
   */
  const dedicatedBankStatementFileNames =
    new Set(
      part === 1
        ? period.bankStatements
            .map(
              (statement) =>
                statement.fileName
                  ?.trim()
                  .toLowerCase() ??
                "",
            )
            .filter(Boolean)
        : [],
    );

  const selectedDocuments =
    monthDocuments.filter(
      (document) => {
        if (
          document.accountingCategory ===
            null ||
          !selectedCategories.includes(
            document.accountingCategory,
          )
        ) {
          return false;
        }

        if (
          part === 1 &&
          document.accountingCategory ===
            AccountingCategory.BANK_STATEMENTS &&
          dedicatedBankStatementFileNames.has(
            document.originalFileName
              .trim()
              .toLowerCase(),
          )
        ) {
          return false;
        }

        return true;
      },
    );

  const statementCount =
    part === 1
      ? period
          .bankStatements
          .length
      : 0;

  const documentCount =
    selectedDocuments.length +
    statementCount;

  const hasMonthlyActivity = part === 1 &&
    (supplierPayments.length > 0 || monthlyAdditionalExpenses.length > 0 || monthlyCustomerPayments.length > 0);

  if (documentCount === 0 && !hasMonthlyActivity) {
    throw new Error(
      `Accounting ZIP Part ${part} has no documents.`,
    );
  }

  // ========================================================
  // ARCHIVE
  // ========================================================

  const output =
    new PassThrough();

  const archive =
    new ZipArchive({
      zlib: {
        level: 9,
      },
    });

  const missingFiles:
    string[] = [];
  const reconstructedStatements: string[] = [];

  let includedFileCount =
    0;

  archive.on(
    "warning",
    (
      warning: Error,
    ) => {
      console.warn(
        "Accounting ZIP warning:",
        warning,
      );
    },
  );

  archive.on(
    "error",
    (
      error: Error,
    ) => {
      output.destroy(
        error,
      );
    },
  );

  archive.pipe(
    output,
  );

  const bufferPromise =
    collectStream(
      output,
    );

  // ========================================================
  // DETAILED DOCUMENT INDEX
  // ========================================================

  const indexRows:
    string[] = [
    [
      "Category",
      "Subcategory",
      "Document Title",
      "Original File",
      "Document Date",
      "Reference Number",
      "Amount",
      "Currency",
    ]
      .map(csvEscape)
      .join(","),
  ];

  /*
   * A SupplierPayable may now retain several supplier documents
   * (for example Deposit Invoice -> Final Invoice).
   *
   * All source documents remain in the ZIP, but the payable's
   * approved amount must appear only once in the detailed index.
   * Use the newest non-payment supplier document as the financial
   * document for that payable.
   */
  const payableFinancialDocumentIds =
    new Set<string>();

  const newestSupplierDocumentByPayable =
    new Map<
      string,
      (typeof selectedDocuments)[number]
    >();

  for (
    const document of
    selectedDocuments
  ) {
    if (
      !document.supplierPayable ||
      document.supplierPayablePayment
    ) {
      continue;
    }

    const payableId =
      document.supplierPayable.id;

    const existing =
      newestSupplierDocumentByPayable.get(
        payableId,
      );

    if (!existing) {
      newestSupplierDocumentByPayable.set(
        payableId,
        document,
      );
      continue;
    }

    const documentDate =
      document.documentDate ??
      document.createdAt;

    const existingDate =
      existing.documentDate ??
      existing.createdAt;

    if (
      documentDate.getTime() >
      existingDate.getTime() ||
      (
        documentDate.getTime() ===
          existingDate.getTime() &&
        document.createdAt.getTime() >
          existing.createdAt.getTime()
      )
    ) {
      newestSupplierDocumentByPayable.set(
        payableId,
        document,
      );
    }
  }

  for (
    const document of
    newestSupplierDocumentByPayable.values()
  ) {
    payableFinancialDocumentIds.add(
      document.id,
    );
  }

  for (
    const document of
    selectedDocuments
  ) {
    if (
      !document.accountingCategory
    ) {
      continue;
    }

    const financialValue =
      document.supplierPayable &&
      !document.supplierPayablePayment &&
      !payableFinancialDocumentIds.has(
        document.id,
      )
        ? {
            amount: "",
            currency: "",
          }
        : getDocumentFinancialValue(
            document,
          );

    const folderName =
      CATEGORY_FOLDER_NAMES[
        document
          .accountingCategory
      ];

    const archiveFileName =
      safeArchiveFileName(
        document.originalFileName,
      );

    if (
      /^https:\/\//i.test(
        document.storagePath,
      )
    ) {
      try {
        const remoteFile =
          await readFinanceFile(
            document.storagePath,
          );

        if (!remoteFile) {
          throw new Error(
            "Stored file could not be read.",
          );
        }

        archive.append(
          remoteFile,
          {
            name:
              `${folderName}/${archiveFileName}`,
          },
        );
      } catch (error) {
        missingFiles.push(
          document.originalFileName,
        );

        console.warn(
          `Accounting file missing: ${document.storagePath}`,
          error,
        );

        continue;
      }
    } else {
      const absolutePath =
        resolvePublicFile(
          document.storagePath,
        );

      if (
        !absolutePath ||
        !existsSync(
          absolutePath,
        )
      ) {
        missingFiles.push(
          document.originalFileName,
        );

        console.warn(
          `Accounting file missing: ${document.storagePath}`,
        );

        continue;
      }

      archive.file(
        absolutePath,
        {
          name:
            `${folderName}/${archiveFileName}`,
        },
      );
    }

    includedFileCount +=
      1;

    indexRows.push(
      [
        folderName,

        document.accountingSubcategory ??
          "",

        document.title,

        document.originalFileName,

        document.documentDate
          ? document.documentDate
              .toISOString()
              .slice(
                0,
                10,
              )
          : "",

        document.referenceNumber ??
          "",

        financialValue.amount,

        financialValue.currency,
      ]
        .map(csvEscape)
        .join(","),
    );
  }

  // ========================================================
  // BANK STATEMENTS
  // ========================================================

  if (
    part === 1
  ) {
    for (
      const statement of
      period.bankStatements
    ) {
      const folderName =
        CATEGORY_FOLDER_NAMES[
          AccountingCategory.BANK_STATEMENTS
        ];

      const accountFolder =
        safeArchiveFileName(
          `${statement.bankAccount.name}-${statement.currency}`,
        );

      const absolutePath =
        statement.fileName
          ? getBankStatementPath(
              year,
              month,
              statement.id,
              statement.fileName,
            )
          : null;

      if (
        absolutePath
      ) {
        const archiveFileName =
          safeArchiveFileName(
            statement.fileName ||
              `bank-statement-${statement.id}.csv`,
          );

        archive.file(
          absolutePath,
          {
            name:
              `${folderName}/${accountFolder}/${archiveFileName}`,
          },
        );

        includedFileCount +=
          1;

        indexRows.push(
          [
            folderName,

            statement.bankAccount
              .name,

            "Bank Statement",

            statement.fileName ??
              "",

            statement.statementDate
              .toISOString()
              .slice(
                0,
                10,
              ),

            "",

            "",

            "",
          ]
            .map(csvEscape)
            .join(","),
        );

        continue;
      }

      const reconstructedCsv =
        buildReconstructedStatementCsv(
          statement.lines,
        );
      reconstructedStatements.push(statement.fileName || statement.bankAccount.name);

      const baseName =
        statement.fileName
          ? path.parse(
              statement.fileName,
            ).name
          : `bank-statement-${statement.id}`;

      const reconstructedFileName =
        safeArchiveFileName(
          `${baseName}-reconstructed.csv`,
        );

      archive.append(
        reconstructedCsv,
        {
          name:
            `${folderName}/${accountFolder}/${reconstructedFileName}`,
        },
      );

      includedFileCount +=
        1;

      indexRows.push(
        [
          folderName,

          statement.bankAccount
            .name,

          "Bank Statement (Reconstructed)",

          reconstructedFileName,

          statement.statementDate
            .toISOString()
            .slice(
              0,
              10,
            ),

          "",

          "",

          "",
        ]
          .map(csvEscape)
          .join(","),
      );
    }
  }

  // ========================================================
  // PART 1 CONSOLIDATED SUMMARIES
  //
  // These summaries DO NOT replace the detailed index.
  //
  // They provide a management/accountant overview while all
  // original source documents remain separately available.
  // ========================================================

  if (
    part === 1
  ) {
    // ======================================================
    // 1. SUPPLIER STATEMENT PAYMENTS
    // Amounts in the Paid column come only from this month's statement lines.
    type SupplierSummary = {
      supplierName: string;
      currency: string;
      payableIds: Set<string>;
      approved: number;
      paid: number;
      balance: number;
    };

    const supplierSummaryMap = new Map<string, SupplierSummary>();
    const supplierPaymentRows = [];

    for (const line of supplierPayments) {
      const payable = line.matchedBankTransaction?.supplierPayablePayment?.payable;
      if (!payable) continue;

      const supplierName = payable.supplierNameSnapshot || "Unspecified Supplier";
      const summaryKey = JSON.stringify([supplierName, line.currency]);
      const summary = supplierSummaryMap.get(summaryKey) ?? {
        supplierName,
        currency: line.currency,
        payableIds: new Set<string>(),
        approved: 0,
        paid: 0,
        balance: 0,
      };

      if (!summary.payableIds.has(payable.id)) {
        summary.payableIds.add(payable.id);
        summary.approved += Number(payable.approvedAmount);
        summary.balance += Number(payable.balance);
      }
      summary.paid += Number(line.amount);
      supplierSummaryMap.set(summaryKey, summary);

      supplierPaymentRows.push([
        line.transactionDate.toISOString().slice(0, 10),
        supplierName,
        payable.internalReference ?? "",
        payable.supplierInvoiceNumber ?? "",
        payable.invoiceDate?.toISOString().slice(0, 10) ?? "",
        line.reference ?? "",
        Number(line.amount).toFixed(2),
        line.currency,
      ]);
    }

    const supplierSummaryRows = Array.from(supplierSummaryMap.values())
      .sort((a, b) => a.currency.localeCompare(b.currency) || a.supplierName.localeCompare(b.supplierName))
      .map((summary) => [
        summary.supplierName,
        summary.currency,
        summary.payableIds.size,
        summary.approved.toFixed(2),
        summary.paid.toFixed(2),
        summary.balance.toFixed(2),
        summary.balance <= 0.005 ? "SETTLED" : "OUTSTANDING",
      ]);

    archive.append(
      `\uFEFF${buildCsv([
        "Supplier", "Currency", "Payables", "Approved / Invoice Total",
        "Paid in Statement Month", "Current Payable Balance", "Current Position",
      ], supplierSummaryRows)}`,
      { name: "SUMMARY/Supplier-Summary.csv" },
    );
    archive.append(
      `\uFEFF${buildCsv([
        "Statement Payment Date", "Supplier", "Payable Reference", "Supplier Invoice Number",
        "Invoice Date", "Statement Reference", "Amount Paid", "Currency",
      ], supplierPaymentRows)}`,
      { name: "SUMMARY/Supplier-Statement-Payments.csv" },
    );

    // ======================================================
    // 2. CUSTOMER PAYMENT SUMMARY
    //
    // Source of truth: Payment records for this accounting
    // month. This avoids requiring a separate FinanceDocument
    // link before a genuine customer receipt appears here.
    // ======================================================

    const customerPaymentRows =
      monthlyCustomerPayments.map(
        (payment) => {
          const payer =
            payment.agencyGroupName ||
            payment.booking?.agencyNameSnapshot ||
            payment.booking?.partnerCompany?.name ||
            payment.booking?.user.travelAgency ||
            payment.booking?.customerName ||
            payment.booking?.groupName ||
            payment.booking?.agentNameSnapshot ||
            payment.booking?.user.fullName ||
            payment.booking?.user.email ||
            "Unspecified Customer / Agent";

          return [
            (payment.paidAt ?? payment.createdAt)
              .toISOString()
              .slice(0, 10),
            payer,
            payment.reference ?? "",
            Number(payment.amount ?? 0).toFixed(2),
            payment.currency,
          ];
        },
      );

    const customerPaymentSummaryCsv =
      buildCsv(
        [
          "Date",
          "Customer / Agent",
          "Reference",
          "Amount Received",
          "Currency",
        ],
        customerPaymentRows,
      );

    archive.append(
      `\uFEFF${customerPaymentSummaryCsv}`,
      {
        name:
          "SUMMARY/Customer-Payments-Summary.csv",
      },
    );

    // ======================================================
    // 3. ADDITIONAL EXPENSE SUMMARY
    // Company-bank costs use matched statement payments. Personal costs are shown separately by expense date.
    const additionalExpenseRows = monthlyAdditionalExpenses.map((expense) => {
      const category = expense.category.replaceAll("_", " ").toLowerCase()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
      const amount = Number(expense.amount ?? 0);
      const statementLines = expense.bankTransactions.flatMap((transaction) =>
        transaction.statementLine ? [transaction.statementLine] : [],
      );
      const companyBank = expense.paymentSource === "COMPANY_BANK";
      const paid = companyBank
        ? statementLines.reduce((total, line) => total + Number(line.amount), 0)
        : expense.paymentStatus === ExpensePaymentStatus.PAID ? amount : 0;
      const paymentDates = companyBank
        ? [...new Set(statementLines.map((line) => line.transactionDate.toISOString().slice(0, 10)))].sort().join("; ")
        : expense.paidAt?.toISOString().slice(0, 10) ?? "";

      return [
        expense.expenseDate.toISOString().slice(0, 10),
        paymentDates,
        companyBank ? "Matched statement" : "Personal expense record",
        expense.vendorName || "Unspecified Payee",
        category,
        expense.paymentReference ?? "",
        expense.description ?? "",
        amount.toFixed(2),
        paid.toFixed(2),
        (expense.paymentStatus === ExpensePaymentStatus.PENDING ? amount : 0).toFixed(2),
        Number(expense.taxAmount ?? 0).toFixed(2),
        expense.currency,
        expense.paymentStatus.replaceAll("_", " "),
      ];
    });

    archive.append(
      `\uFEFF${buildCsv([
        "Expense Date", "Payment Date(s)", "Payment Evidence", "Vendor / Payee", "Category",
        "Reference", "Description", "Total", "Paid", "Pending", "VAT / Tax", "Currency", "Payment Status",
      ], additionalExpenseRows)}`,
      { name: "SUMMARY/Additional-Expenses-Summary.csv" },
    );
  }

  // ========================================================
  // STRICT PACKAGE CHECK
  // ========================================================

  if (
    strict &&
    missingFiles.length >
      0
  ) {
    archive.abort();

    output.destroy();

    throw new Error(
      `Accounting package is incomplete. Missing files: ${missingFiles.join(
        ", ",
      )}`,
    );
  }

  // ========================================================
  // DETAILED INDEX
  // ========================================================

  // The index is a generated aid, not an accounting document.
  // Do not add a header-only / empty index to the ZIP.
  if (indexRows.length > 1) {
    const indexFileName =
      `Epoch-Journeys-Accounting-${year}-${String(
        month,
      ).padStart(
        2,
        "0",
      )}-Part-${part}-Index.csv`;

    archive.append(
      `\uFEFF${indexRows.join(
        "\n",
      )}`,
      {
        name: indexFileName,
      },
    );
  }

  // ========================================================
  // FINALIZE
  // ========================================================

  await archive.finalize();

  const buffer =
    await bufferPromise;

  const fileName =
    `Epoch-Journeys-Accounting-${year}-${String(
      month,
    ).padStart(
      2,
      "0",
    )}-Part-${part}.zip`;

  return {
    buffer,
    fileName,
    documentCount,
    includedFileCount,
    missingFiles,
    reconstructedStatements,
  };
}

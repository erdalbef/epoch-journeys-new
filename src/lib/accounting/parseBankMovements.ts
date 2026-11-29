import { BankStatementLineMatchStatus, BankTransactionDirection, Prisma } from "@prisma/client";
import { read, utils } from "xlsx";

const DATE_HEADERS = ["date", "transactiondate", "bookingdate", "posteddate", "postingdate", "датанаоперация", "датаоперация", "дата"];
const DEBIT_HEADERS = ["debit", "debitamount", "withdrawal", "дебит", "дебитнасума"];
const CREDIT_HEADERS = ["credit", "creditamount", "deposit", "кредит", "кредитнасума"];
const AMOUNT_HEADERS = ["amount", "transactionamount", "value", "сума"];
const MAX_MOVEMENTS = 20_000;

type CsvRow = Record<string, string>;

function normalizeHeader(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/\s*\((?:eur|bgn|usd|gbp|евро|лв\.?)\)\s*$/i, "")
    .replace(/[\s_-]+/g, "");
}

function parseCsv(text: string) {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;

  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];

    if (quoted) {
      if (character === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 1;
        } else {
          quoted = false;
        }
      } else {
        field += character;
      }

      continue;
    }

    if (character === '"') {
      quoted = true;
      continue;
    }

    if (character === ",") {
      row.push(field);
      field = "";
      continue;
    }

    if (character === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      continue;
    }

    if (character !== "\r") {
      field += character;
    }
  }

  row.push(field);

  if (row.some((value) => value.trim())) {
    rows.push(row);
  }

  return rows;
}

function toRows(parsed: string[][]) {

  if (parsed.length < 2) {
    throw new Error(
      "The movements file must contain a header row and at least one transaction.",
    );
  }

  const headers = parsed[0].map(normalizeHeader);

  return parsed
    .slice(1)
    .filter((row) => row.some((value) => value.trim()))
    .map((row) => {
      const item: CsvRow = Object.create(null);

      headers.forEach((header, index) => {
        if (header) {
          item[header] = (row[index] || "").trim();
        }
      });

      return item;
    });
}

function firstValue(row: CsvRow, aliases: string[]) {
  for (const alias of aliases) {
    const value = row[alias];

    if (typeof value === "string" && value.trim()) {
      return value.trim();
    }
  }

  return "";
}

export function parseNumber(value: string) {
  const raw = value
    .trim()
    .replace(/\s/g, "")
    .replace(/[€£$]/g, "");

  if (!raw) {
    return null;
  }

  let normalized = raw;

  const comma = raw.lastIndexOf(",");
  const dot = raw.lastIndexOf(".");

  if (comma >= 0 && dot >= 0) {
    if (comma > dot) {
      normalized = raw.replace(/\./g, "").replace(",", ".");
    } else {
      normalized = raw.replace(/,/g, "");
    }
  } else if (comma >= 0) {
    const decimals = raw.length - comma - 1;

    normalized =
      decimals === 2
        ? raw.replace(/\./g, "").replace(",", ".")
        : raw.replace(/,/g, "");
  } else {
    normalized = raw.replace(/,/g, "");
  }

  const parsed = Number(normalized);

  return Number.isFinite(parsed) ? parsed : null;
}

function parseDate(
  value: string,
  expectedYear?: number,
  expectedMonth?: number,
) {
  const trimmed = value.trim();
  if (!trimmed) {
    return null;
  }
  function validDate(year: number, month: number, day: number) {
    const date = new Date(
      Date.UTC(year, month - 1, day, 12, 0, 0),
    );
    if (
      date.getUTCFullYear() !== year ||
      date.getUTCMonth() !== month - 1 ||
      date.getUTCDate() !== day
    ) {
      return null;
    }
    return date;
  }
  // ISO: YYYY-MM-DD
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:$|[T\s])/.exec(
    trimmed,
  );
  if (iso) {
    const [, yearText, monthText, dayText] = iso;
    return validDate(
      Number(yearText),
      Number(monthText),
      Number(dayText),
    );
  }
  // Slash/dot/dash dates may be DD/MM/YYYY or MM/DD/YYYY.
  // If the selected statement month is known, prefer the interpretation
  // that belongs to that statement month.
  const local =
    /^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/.exec(trimmed);
  if (local) {
    const [, firstText, secondText, yearText] = local;
    const first = Number(firstText);
    const second = Number(secondText);
    const year = Number(yearText);
    const european = validDate(year, second, first);
    const american = validDate(year, first, second);
    if (
      expectedYear &&
      expectedMonth
    ) {
      const expectedCandidates = [european, american].filter(
        (candidate): candidate is Date =>
          Boolean(candidate) &&
          candidate!.getUTCFullYear() === expectedYear &&
          candidate!.getUTCMonth() + 1 === expectedMonth,
      );
      if (expectedCandidates.length === 1) {
        return expectedCandidates[0];
      }
    }
    // Unambiguous values: 15/09 must be DD/MM, 09/15 must be MM/DD.
    if (first > 12) {
      return european;
    }
    if (second > 12) {
      return american;
    }
    // For genuinely ambiguous values, retain European preference unless
    // the statement-month context above resolved it.
    return european ?? american;
  }
  return null;
}

function parseDirection(value: string) {
  const normalized = value.trim().toUpperCase();

  if (
    ["IN", "CREDIT", "CR", "C", "RECEIPT", "DEPOSIT", "КРЕДИТ", "К"].includes(
      normalized,
    )
  ) {
    return BankTransactionDirection.IN;
  }

  if (
    ["OUT", "DEBIT", "DR", "D", "PAYMENT", "WITHDRAWAL", "ДЕБИТ", "Д"].includes(
      normalized,
    )
  ) {
    return BankTransactionDirection.OUT;
  }

  return null;
}

function parseStatementLine(
  row: CsvRow,
  currency: string,
  statementDate: Date,
) {
  const dateText = firstValue(row, DATE_HEADERS);

  const expectedYear = statementDate.getUTCFullYear();
  const expectedMonth = statementDate.getUTCMonth() + 1;
  const transactionDate = parseDate(
    dateText,
    expectedYear,
    expectedMonth,
  );

  if (!transactionDate) {
    throw new Error(
      `Invalid or missing transaction date: "${dateText || "blank"}".`,
    );
  }

  const valueDateText = firstValue(row, ["valuedate", "вальор", "датавальор"]);

  const debitText = firstValue(row, DEBIT_HEADERS);
  const creditText = firstValue(row, CREDIT_HEADERS);
  const amountText = firstValue(row, AMOUNT_HEADERS);
  const debit = parseNumber(debitText);
  const credit = parseNumber(creditText);
  const amountValue = parseNumber(amountText);
  if ((debitText && debit === null) || (creditText && credit === null) || (amountText && amountValue === null)) {
    throw new Error("A movement amount could not be read.");
  }

  const directionText = firstValue(row, [
    "direction",
    "drcr",
    "creditdebit",
  ]);

  let direction: BankTransactionDirection | null = null;
  let amount: number | null = null;

  if (credit && debit) {
    throw new Error(`Both debit and credit are populated for the row dated ${dateText}.`);
  }
  if (credit !== null && Math.abs(credit) > 0.000001) {
    direction = BankTransactionDirection.IN;
    amount = Math.abs(credit);
  } else if (debit !== null && Math.abs(debit) > 0.000001) {
    direction = BankTransactionDirection.OUT;
    amount = Math.abs(debit);
  } else if (amountValue !== null) {
    const listedDirection = parseDirection(directionText || firstValue(row, ["type", "вид"]));
    if (directionText && !listedDirection) throw new Error("The movement direction could not be read.");
    direction =
      listedDirection ||
      (amountValue < 0
        ? BankTransactionDirection.OUT
        : BankTransactionDirection.IN);

    amount = Math.abs(amountValue);
  }

  if (!direction || amount === null || amount <= 0) {
    throw new Error(
      `Could not determine amount/direction for statement row dated ${dateText}.`,
    );
  }

  const description =
    firstValue(row, [
      "description",
      "details",
      "memo",
      "narrative",
      "transactiondescription",
      "основание",
      "описание",
      "детайли",
    ]) || null;

  const reference =
    firstValue(row, [
      "reference",
      "ref",
      "transactionreference",
      "paymentreference",
      "референция",
      "номернадокумент",
    ]) || null;

  const balance = parseNumber(
    firstValue(row, [
      "balance",
      "runningbalance",
      "closingbalance",
      "салдо",
      "наличност",
    ]),
  );

  return {
    transactionDate,
    valueDate: valueDateText
      ? parseDate(
          valueDateText,
          expectedYear,
          expectedMonth,
        )
      : null,
    description,
    reference,
    amount: new Prisma.Decimal(amount),
    direction,
    currency,
    balance:
      balance === null ? null : new Prisma.Decimal(balance),
    matchStatus: BankStatementLineMatchStatus.UNMATCHED,
    rawData: row as Prisma.InputJsonObject,
  };
}

export function parseBankMovements(
  bytes: Buffer,
  extension: string,
  currency: string,
  statementDate: Date,
) {
  let rows: CsvRow[];
  if (extension === ".csv") {
    rows = toRows(parseCsv(bytes.toString("utf-8")));
  } else {
    let workbook;
    try {
      workbook = read(bytes, { type: "buffer", cellDates: true, sheetRows: MAX_MOVEMENTS + 102, cellHTML: false, cellFormula: false });
    } catch {
      throw new Error("The Excel workbook could not be opened. Select the bank’s .xls or .xlsx movements export.");
    }

    const movementsSheets = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet?.["!ref"]) continue;
      const range = utils.decode_range(sheet["!ref"]);
      const headerRange = { s: range.s, e: { r: Math.min(range.e.r, range.s.r + 99), c: Math.min(range.e.c, range.s.c + 99) } };
      const candidateRows = utils.sheet_to_json<unknown[]>(sheet, { header: 1, range: headerRange, defval: "", blankrows: true });
      const headerAt = candidateRows.findIndex((cells) => {
        const headers = cells.map((value) => typeof value === "string" ? normalizeHeader(value) : "");
        return DATE_HEADERS.some((key) => headers.includes(key)) &&
          [...DEBIT_HEADERS, ...CREDIT_HEADERS, ...AMOUNT_HEADERS].some((key) => headers.includes(key));
      });
      if (headerAt !== -1) movementsSheets.push({ sheet, range, headerRow: headerRange.s.r + headerAt });
    }
    if (movementsSheets.length !== 1) {
      throw new Error(movementsSheets.length
        ? "More than one worksheet contains movements. Upload the workbook for a single account and statement period."
        : "No movements table was found. The workbook needs a transaction date and an amount or debit/credit columns.");
    }
    const { sheet, range, headerRow } = movementsSheets[0];
    if (range.e.r - headerRow > MAX_MOVEMENTS || range.e.c - range.s.c >= 100 || sheet["!fullref"]) {
      throw new Error("The workbook exceeds the supported limit of 20,000 movements or 100 columns.");
    }
    const cells = utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      range: { s: { r: headerRow, c: range.s.c }, e: range.e },
      defval: "",
      blankrows: false,
    });
    const dateColumns = cells[0]?.flatMap((value, index) =>
      typeof value === "string" && DATE_HEADERS.includes(normalizeHeader(value)) ? [index] : [],
    ) ?? [];
    rows = toRows(cells.filter((row, index) => {
      if (index === 0) return true;
      if (dateColumns.some((column) => row[column] instanceof Date || /[0-9]/.test(String(row[column] ?? "")))) return true;
      const label = row.find((value) => typeof value === "string" && value.trim());
      return typeof label !== "string" ||
        !/^(grand total|total|opening balance|closing balance|общо|начално салдо|крайно салдо)(?=\s|:|$)/i.test(label.trim());
    }).map((row) => row.map((value) =>
      value instanceof Date && Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : String(value ?? ""),
    )));
  }

  if (rows.length === 0 || rows.length > MAX_MOVEMENTS) {
    throw new Error("Select a file containing between 1 and 20,000 movements.");
  }
  return rows.map((row, index) => {
    try {
      return parseStatementLine(row, currency, statementDate);
    } catch (error) {
      const detail = error instanceof Error ? error.message : "Invalid movement.";
      throw new Error(`Movement ${index + 1}: ${detail}`);
    }
  });
}

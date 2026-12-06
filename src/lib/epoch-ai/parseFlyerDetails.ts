import { tourFlyerSchema, type TourFlyerDraft } from "./tourFlyerDraft";

type BookingField = keyof Pick<TourFlyerDraft,
  "priest" | "groupLeader" | "groupLeaderContact" | "price" | "deposit" |
  "paymentSchedule" | "singleSupplement" | "earlyDiscount"
>;

const usd = /\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,2})?)(?!\d|[.,]\d)/;
const phone = /(?:\+1[ .-]?)?(?:\(\d{3}\)|\b\d{3})[ .-]*\d{3}[ .-]*\d{4}\b/;
const contactLabel = /\b(?:phone|e-?mail|glory tours)\s*:/i;
const email = /\b[^\s@]+@[^\s@]+\.[^\s@]+/;
const dollars = new Intl.NumberFormat("en-US", {
  style: "currency", currency: "USD",
});

function formatCents(cents: number) {
  return dollars.format(cents / 100).replace(/\.00$/, "");
}

function amountCents(value: string) {
  const amount = value.match(usd)?.[1]?.replace(/,/g, "");
  if (!amount) return null;
  const cents = Math.round(Number(amount) * 100);
  return Number.isSafeInteger(cents) ? cents : null;
}

function dateLabel(text: string) {
  const date = text.match(/^(\d{1,2})\/(\d{1,2})(?:\/(\d{4}))?$/);
  if (!date) return text;
  const [, month, day, year] = date;
  const candidate = new Date(Date.UTC(Number(year || 2000), Number(month) - 1, Number(day)));
  if (candidate.getUTCMonth() !== Number(month) - 1 || candidate.getUTCDate() !== Number(day)) return text;
  return new Intl.DateTimeFormat("en-US", {
    month: "long", day: "numeric", year: year ? "numeric" : undefined, timeZone: "UTC",
  }).format(candidate);
}

function parsePayment(value: string) {
  const prefix = value.match(/^(deposit|balance|bal\.?|final(?:\s+payment)?|\d+(?:st|nd|rd|th)(?:\s+payment)?)\s*[:.\-]?\s*/i);
  if (!prefix) return null;
  const body = value.slice(prefix[0].length).replace(/^due\s*:?\s*/i, "");
  const amount = body.match(usd);
  const cents = amountCents(body);
  if (amount?.index === undefined || cents === null) return null;

  const rest = body.slice(amount.index + amount[0].length).replace(/^[.,:\s]+|[.,:\s]+$/g, "");
  const due = rest.replace(/^(?:[-–—,]\s*|(?:due(?:\s+on)?|on|by)\s*:?\s*)/i, "");
  const label = prefix[1].toLowerCase();
  const deposit = label === "deposit";
  const display = deposit ? "Deposit" : /^bal|^final/.test(label) ? "Balance" : `${label.split(/\s/)[0]} payment`;
  return {
    deposit, display, cents,
    text: `${display} ${formatCents(cents)}${due ? ` – ${dateLabel(due)}` : ""}`,
    missingYear: /(?:\d{1,2}\/\d{1,2}|\b[A-Z][a-z]{2,}\s+\d{1,2})(?:\b|$)/.test(due) && !/\b\d{4}\b/.test(due),
  };
}

export function parseFlyerDetails(raw: string) {
  const fields: Partial<Record<BookingField, string>> = {};
  const skipped: string[] = [];
  const payments = new Map<string, NonNullable<ReturnType<typeof parsePayment>>>();
  let expectContact = false;
  let followUpDate = false;

  const fill = (key: BookingField, value: string, source: string) => {
    const validated = tourFlyerSchema.shape[key].safeParse(value);
    if (!validated.success || (fields[key] && fields[key] !== validated.data)) {
      skipped.push(source);
    } else if (validated.data) {
      fields[key] = validated.data;
    }
  };

  const contact = (value: string, source: string) => {
    const contactStart = value.search(new RegExp([phone.source, contactLabel.source, email.source].join("|"), "i"));
    const name = (contactStart < 0 ? value : value.slice(0, contactStart)).replace(/[\s,:;|–—-]+$/, "");
    if (name) fill("groupLeader", name, source);
    if (contactStart >= 0) {
      const details = value.slice(contactStart).replace(/\be-?mail\s*:\s*/i, "Email: ");
      fill("groupLeaderContact", details, source);
    }
  };

  for (const rawLine of raw.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^(?:[-•]\s+|#+\s*)/, "").replace(/\*\*/g, "").trim();
    if (!line) continue;

    const priest = line.match(/^(?:spiritual director|priest)\s*:\s*(.+)$/i);
    const regularPrice = line.match(/^(?:(?:regular|tour)\s+price|price|cost)\s*:\s*(.+)$/i);
    const single = line.match(/^single(?:\s+supplement)?\s*[:.\-]?\s*(.+)$/i);
    const discount = line.match(/^(?:early(?:\s+(?:registration|booking))?\s+discount|discount)\s*[:.\-]?\s*(.+)$/i);
    const namedContact = line.match(/^(?:group leader|reservations(?: contact)?|contact)\s*:\s*(.+)$/i);
    const reservationHeading = line.match(/^(?:for more information and reservations|reservations contact)(?:\s+please\s+(?:call|contact))?\s*:?\s*(.*)$/i);
    const payment = parsePayment(line);

    if (priest) fill("priest", priest[1], line);
    else if (regularPrice) fill("price", regularPrice[1], line);
    else if (single && amountCents(single[1]) !== null) fill("singleSupplement", single[1].replace(/\s+extra$/i, ""), line);
    else if (discount && amountCents(discount[1]) !== null) {
      const text = discount[1].replace(/\btill\b/i, "through");
      fill("earlyDiscount", `Early registration discount ${text}`, line);
      followUpDate ||= /\b(?:through|until|by)\b/i.test(text) && !/\b\d{4}\b/.test(text);
    } else if (payment) {
      const previous = payments.get(payment.display);
      if (previous && previous.text !== payment.text) skipped.push(line);
      else payments.set(payment.display, payment);
      followUpDate ||= payment.missingYear;
    } else if (/^(?:terms of payment|payment (?:terms|schedule))\s*:?$/i.test(line)) continue;
    else if (/^glory tours\s*:/i.test(line) && fields.groupLeaderContact) {
      const joined = `${fields.groupLeaderContact}  ${line}`;
      if (tourFlyerSchema.shape.groupLeaderContact.safeParse(joined).success) fields.groupLeaderContact = joined;
      else skipped.push(line);
    } else if (reservationHeading) {
      if (reservationHeading[1]) contact(reservationHeading[1], line);
      expectContact = !reservationHeading[1];
      continue;
    } else if (namedContact || expectContact || phone.test(line) && email.test(line)) {
      contact(namedContact?.[1] ?? line, line);
    } else {
      skipped.push(line);
    }
    expectContact = false;
  }

  const deposit = payments.get("Deposit");
  if (deposit) fill("deposit", deposit.text, deposit.text);
  const installments = [...payments.values()].filter((payment) => !payment.deposit).map((payment) => payment.text);
  if (installments.length) fill("paymentSchedule", installments.join("\n"), installments.join("\n"));
  const total = [...payments.values()].reduce((sum, payment) => sum + payment.cents, 0);

  return {
    fields,
    skipped,
    paymentTotal: payments.size && Number.isSafeInteger(total) ? formatCents(total) : null,
    missingDateYear: followUpDate,
  };
}

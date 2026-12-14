export type SupplierInformationField =
  | "legalName"
  | "taxNumber"
  | "address"
  | "postalCode"
  | "website"
  | "email"
  | "phone";

type Attribution =
  | "SUPPLIER_LABEL"
  | "UNASSIGNED";

type InformationCandidate = {
  field: SupplierInformationField;
  value: string;
  attribution: Attribution;
  sourceLine: number;
};

const MAX_CHARACTERS = 40_000;
const MAX_LINES = 250;
const MAX_CANDIDATES_PER_FIELD = 5;

const fieldLabels = new Map<string, SupplierInformationField>([
  ["legal name", "legalName"],
  ["company name", "legalName"],
  ["name", "legalName"],
  ["denominacao social", "legalName"],
  ["razao social", "legalName"],

  ["vat", "taxNumber"],
  ["vat number", "taxNumber"],
  ["vat no", "taxNumber"],
  ["vat id", "taxNumber"],
  ["tax number", "taxNumber"],
  ["tax id", "taxNumber"],
  ["nif", "taxNumber"],
  ["nipc", "taxNumber"],
  ["contribuinte", "taxNumber"],
  ["numero de contribuinte", "taxNumber"],

  ["address", "address"],
  ["registered address", "address"],
  ["street address", "address"],
  ["morada", "address"],
  ["endereco", "address"],

  ["postal code", "postalCode"],
  ["postcode", "postalCode"],
  ["zip code", "postalCode"],
  ["codigo postal", "postalCode"],

  ["website", "website"],
  ["web", "website"],
  ["site", "website"],

  ["email", "email"],
  ["e-mail", "email"],
  ["correio eletronico", "email"],

  ["telephone", "phone"],
  ["phone", "phone"],
  ["tel", "phone"],
  ["telefone", "phone"],
  ["contact number", "phone"],
]);

function normalizeLabel(value: string) {
  return value
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\./g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function validValue(
  field: SupplierInformationField,
  value: string,
) {
  if (
    value.length < 2 ||
    value.length > 180 ||
    /[\x00-\x1f\x7f]/.test(value)
  ) return false;

  const digits = value.replace(/\D/g, "");

  switch (field) {
    case "taxNumber":
      return /^[a-z0-9][a-z0-9 .-]{4,24}$/i.test(value)
        && digits.length >= 5
        && digits.length <= 20;

    case "postalCode":
      return /^[a-z0-9 -]{2,12}$/i.test(value)
        && digits.length > 0;

    case "email":
      return /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}$/i
        .test(value);

    case "phone":
      return /^\+?[0-9(). -]{7,32}$/.test(value)
        && digits.length >= 7
        && digits.length <= 15;

    case "website":
      try {
        if (!/^(?:https?:\/\/|www\.)/i.test(value)) {
          return false;
        }

        const url = new URL(
          /^www\./i.test(value)
            ? `https://${value}`
            : value,
        );

        return (
          (url.protocol === "https:" ||
            url.protocol === "http:") &&
          !url.username &&
          !url.password &&
          !url.port &&
          !url.search &&
          !url.hash &&
          /^[a-z0-9.-]+\.[a-z]{2,63}$/i.test(url.hostname)
        );
      } catch {
        return false;
      }

    default:
      return /\p{L}/u.test(value);
  }
}

export function extractSupplierInformation(text: string) {
  const rawLines = text
    .slice(0, MAX_CHARACTERS)
    .split(/\r?\n/);

  const candidates: InformationCandidate[] = [];
  let customerFieldsExcluded = 0;
  let candidateLimitReached = false;

  for (
    let index = 0;
    index < Math.min(rawLines.length, MAX_LINES);
    index += 1
  ) {
    const line = rawLines[index].trim();

    if (!line || line.length > 300) continue;

    // Explicit labels first. Also support a simple VAT label
    // followed by a number without a colon.
    const match =
      /^(.{1,60}?)(?:\s*:\s*|\t+)(.+)$/.exec(line)
      ?? /^(.{1,60}?)\s+((?:[a-z]{2}\s*)?[0-9][0-9 .-]{4,24})$/i
        .exec(line);

    if (!match) continue;

    let label = normalizeLabel(match[1]);
    const value = match[2].trim();

    const supplierPrefix =
      /^(supplier|seller|vendor|fornecedor|emitente)\s+/;

    const customerPrefix =
      /^(customer|buyer|client|cliente|adquirente|bill to)\s+/;

    if (customerPrefix.test(label)) {
      const customerLabel = label.replace(customerPrefix, "");

      if (fieldLabels.has(customerLabel)) {
        customerFieldsExcluded += 1;
      }

      continue;
    }

    const supplierLabel = supplierPrefix.test(label);

    if (supplierLabel) {
      label = label.replace(supplierPrefix, "");
    }

    const field = fieldLabels.get(label);

    if (!field || !validValue(field, value)) continue;

    const attribution: Attribution =
      supplierLabel ? "SUPPLIER_LABEL" : "UNASSIGNED";

    const duplicate = candidates.some(
      (candidate) =>
        candidate.field === field &&
        candidate.value.toLowerCase() === value.toLowerCase() &&
        candidate.attribution === attribution,
    );

    if (duplicate) continue;

    if (
      candidates.filter(
        (candidate) => candidate.field === field,
      ).length >= MAX_CANDIDATES_PER_FIELD
    ) {
      candidateLimitReached = true;
      continue;
    }

    candidates.push({
      field,
      value,
      attribution,
      sourceLine: index + 1,
    });
  }

  // Recognize compact Portuguese company information blocks.
  // Document position alone does not establish ownership.

  function appendBlockCandidate(
    field: SupplierInformationField,
    value: string,
    sourceLine: number,
  ) {
    const cleaned = value.trim();

    if (!validValue(field, cleaned)) return;

    if (candidates.some(
      (candidate) =>
        candidate.field === field &&
        candidate.value.toLowerCase() === cleaned.toLowerCase() &&
        candidate.attribution === "UNASSIGNED",
    )) return;

    if (
      candidates.filter(
        (candidate) => candidate.field === field,
      ).length >= MAX_CANDIDATES_PER_FIELD
    ) {
      candidateLimitReached = true;
      return;
    }

    candidates.push({
      field,
      value: cleaned,
      attribution: "UNASSIGNED",
      sourceLine,
    });
  }

  const companyBlockPattern =
    /^(.{3,150}?\b(?:LDA|LIMITADA|S\.?\s*A\.?))\.?\s+NIF\s*:?\s*((?:PT\s*)?\d{3}\s*\d{3}\s*\d{3})$/iu;

  const addressBlockPattern =
    /^((?:Rua|R\.|Avenida|Av\.|Travessa|Tv\.|Largo|Pra[c\u00e7]a|Estrada|Alameda)\s+.{3,100}?)\s+(\d{4}-\d{3})\s+([\p{L}][\p{L}\s.'-]{0,60}?)\s+Portugal(?:\s+T\s*:\s*(\+351(?:[ .-]*\d){9})(?:\s+F\s*:\s*\+351(?:[ .-]*\d){9})?)?(?:\s+E\s*:\s*([^\s]+))?\s*$/iu;

  for (
    let index = 0;
    index < Math.min(rawLines.length, MAX_LINES);
    index += 1
  ) {
    const line = rawLines[index].trim();

    if (!line || line.length > 300) continue;

    if (
      /^(customer|buyer|client|cliente|adquirente|bill to|ship to|destinatario)\b/
        .test(normalizeLabel(line))
    ) continue;

    const company = companyBlockPattern.exec(line);

    if (!company) continue;

    appendBlockCandidate(
      "legalName",
      company[1],
      index + 1,
    );

    appendBlockCandidate(
      "taxNumber",
      company[2],
      index + 1,
    );

    // Contact information must appear on the next
    // non-empty line within the same short block.
    for (
      let nextIndex = index + 1;
      nextIndex < Math.min(
        index + 4,
        rawLines.length,
        MAX_LINES,
      );
      nextIndex += 1
    ) {
      const nextLine = rawLines[nextIndex].trim();

      if (!nextLine) continue;

      if (nextLine.length > 300) break;

      const contact = addressBlockPattern.exec(nextLine);

      if (!contact) break;

      appendBlockCandidate(
        "address",
        contact[1],
        nextIndex + 1,
      );

      appendBlockCandidate(
        "postalCode",
        contact[2],
        nextIndex + 1,
      );

      if (contact[4]) {
        appendBlockCandidate(
          "phone",
          contact[4],
          nextIndex + 1,
        );
      }

      if (contact[5]) {
        appendBlockCandidate(
          "email",
          contact[5],
          nextIndex + 1,
        );
      }

      break;
    }
  }

  return {
    candidates,
    customerFieldsExcluded,
    candidateLimitReached,
    previewLimited:
      text.length > MAX_CHARACTERS ||
      rawLines.length > MAX_LINES,
    method: "LOCAL_LABEL_EXTRACTION" as const,
    supplierIdentityVerified: false as const,
    taxRegistrationVerified: false as const,
    administratorReviewRequired: true as const,
    automaticAction: false as const,
  };
}
import type { CustomTourRequest, Prisma } from "@prisma/client";

export const pendingQuoteRequests = {
  status: { in: ["NEW", "IN_REVIEW"] },
  quotes: {
    none: {
      status: { not: "CANCELLED" },
      OR: [
        { sentAt: { not: null } },
        { status: { in: ["SENT", "ACCEPTED", "CONVERTED"] } },
      ],
    },
  },
} satisfies Prisma.CustomTourRequestWhereInput;

export const requestDraftSelection = {
  where: { status: "DRAFT" },
  orderBy: [{ createdAt: "desc" }, { id: "desc" }],
  select: { id: true, quoteReference: true, quoteNumber: true },
} satisfies Prisma.QuoteFindFirstArgs;

type RequestSource = Pick<CustomTourRequest,
  "id" | "requestReference" | "userId" | "title" | "destination" | "destinations" |
  "tourId" | "groupName" | "groupLeaderName" | "estimatedPax" | "complimentaryPlaces" |
  "startDate" | "endDate" | "alternativeStartDate" | "durationDays" | "datesFlexible" |
  "needsFlights" | "landOnly" | "dailyMassRequested" | "priestTraveling" |
  "guideLanguage" | "specialChurchRequests" | "accommodationLevel" | "roomPreference" |
  "singleRooms" | "doubleRooms" | "twinRooms" | "tripleRooms" | "extensionRequest" |
  "notes" | "specialRequests" | "budgetPerPerson" | "totalBudget" | "currency"
>;

const dateOnly = (date: Date | null) => date?.toISOString().slice(0, 10) ?? "";

export function readPreferredTravelMonth(notes?: string | null) {
  return notes?.match(/^Preferred travel month:[\t ]*(\d{4}-(?:0[1-9]|1[0-2]))[\t ]*\r?$/m)?.[1] ?? null;
}

export function buildQuoteRequestHandoff(request: RequestSource, tourTitle?: string) {
  const startDate = dateOnly(request.startDate);
  const endDate = dateOnly(request.endDate);
  const totalPilgrims = request.estimatedPax && request.estimatedPax > 0 ? request.estimatedPax : null;
  const requestedComplimentary = Math.max(0, request.complimentaryPlaces ?? 0);
  const complimentaryPlaces = totalPilgrims !== null && requestedComplimentary < totalPilgrims
    ? requestedComplimentary
    : 0;

  const noteLines = (request.notes ?? "").split(/\r?\n/);
  const note = (label: string) =>
    noteLines.find(line => line.startsWith(label))?.slice(label.length).trim();
  const preferredMonth = readPreferredTravelMonth(request.notes);
  const flightAirport = note("International flight departure airport/city:");
  const mass = note("Mass preference:") || (request.dailyMassRequested ? "Daily Mass" : "");
  const priest = note("Priest / Chaplain:") || (request.priestTraveling ? "Yes" : "");
  const otherNotes = noteLines.filter(line => ![
    "Preferred travel dates:", "Preferred travel month:", "International flight departure airport/city:",
    "Mass preference:", "Priest / Chaplain:",
  ].some(label => line.startsWith(label))).join("\n").trim();

  const title = request.title?.trim() || tourTitle?.trim() ||
    (request.destination?.trim() ? `${request.destination.trim()} Pilgrimage` : "");

  const details = [
    { label: "Parish / Group Name", value: request.groupName },
    { label: "Group leader", value: request.groupLeaderName },
    { label: "Main destination", value: request.destination },
    { label: "Other destinations", value: request.destinations.filter(city => city !== request.destination).join(", ") },
    { label: "Requested dates", value: [startDate, endDate].filter(Boolean).join(" to ") },
    { label: "Preferred month", value: preferredMonth },
    { label: "Alternative start date", value: dateOnly(request.alternativeStartDate) },
    { label: "Date flexibility", value: request.datesFlexible ? "Flexible" : "" },
    { label: "Requested duration", value: request.durationDays ? `${request.durationDays} days` : "" },
    { label: "Estimated total pilgrims", value: totalPilgrims?.toString() },
    { label: "Complimentary places requested", value: requestedComplimentary ? String(requestedComplimentary) : "" },
    { label: "Package", value: request.needsFlights ? "Land + international flights" : request.landOnly ? "Land only" : "" },
    { label: "Departure airport / city", value: flightAirport },
    { label: "Mass", value: mass },
    { label: "Priest / Chaplain traveling", value: priest },
    { label: "Guide language", value: request.guideLanguage },
    { label: "Churches / Shrines", value: request.specialChurchRequests },
    { label: "Accommodation", value: request.accommodationLevel },
    { label: "Room preference", value: request.roomPreference },
    { label: "Room counts requested", value: [
      request.singleRooms ? `${request.singleRooms} single` : "",
      request.doubleRooms ? `${request.doubleRooms} double` : "",
      request.twinRooms ? `${request.twinRooms} twin` : "",
      request.tripleRooms ? `${request.tripleRooms} triple` : "",
    ].filter(Boolean).join(", ") },
    { label: "Extension", value: request.extensionRequest },
    { label: "Budget per pilgrim", value: request.budgetPerPerson ? `${request.budgetPerPerson} ${request.currency}` : "" },
    { label: "Total budget", value: request.totalBudget ? `${request.totalBudget} ${request.currency}` : "" },
    { label: "Special requests", value: request.specialRequests },
    { label: "Notes", value: otherNotes },
  ].flatMap(({ label, value }) => value?.trim() ? [{ label, value: value.trim() }] : []);

  return {
    id: request.id,
    reference: request.requestReference,
    agentId: request.userId,
    tourId: request.tourId,
    title,
    startDate,
    endDate,
    totalPilgrims,
    payingPilgrims: totalPilgrims === null ? null : totalPilgrims - complimentaryPlaces,
    complimentaryPlaces,
    needsGroupReview: totalPilgrims === null || requestedComplimentary !== complimentaryPlaces,
    details,
  };
}

export type QuoteRequestHandoff = ReturnType<typeof buildQuoteRequestHandoff>;

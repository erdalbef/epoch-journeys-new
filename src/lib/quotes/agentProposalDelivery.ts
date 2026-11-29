import type { Prisma } from "@prisma/client";

export const agentProposalDeliveryKind = "AGENT_PROPOSAL";

export const sentAgentProposalActivity = {
  action: "SENT",
  meta: { path: ["deliveryKind"], equals: agentProposalDeliveryKind },
} satisfies Prisma.QuoteActivityWhereInput;

export function sentAgentProposalWhere(agentId: string): Prisma.QuoteWhereInput {
  return {
    status: { in: ["SENT", "ACCEPTED", "CONVERTED"] },
    OR: [{ agentId }, { agentId: null }],
    activities: { some: sentAgentProposalActivity },
  };
}

export function sentAgentProposalPath(meta: Prisma.JsonValue | null) {
  if (!meta || typeof meta !== "object" || Array.isArray(meta)) return null;
  return typeof meta.pdfPath === "string" && meta.pdfPath ? meta.pdfPath : null;
}

export function agentProposalHref(requestId: string, quoteId: string) {
  return `/api/b2b/custom-requests/${encodeURIComponent(requestId)}/quotes/${encodeURIComponent(quoteId)}/pdf`;
}

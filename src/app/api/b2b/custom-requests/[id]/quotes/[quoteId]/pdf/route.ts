import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import {
  sentAgentProposalActivity,
  sentAgentProposalPath,
  sentAgentProposalWhere,
} from "@/lib/quotes/agentProposalDelivery";
import { getCurrentApiActor } from "@/lib/security/getCurrentApiActor";
import { readPrivateAgentQuotePdf } from "@/lib/storage/agentQuotePdfStorage";

export const runtime = "nodejs";

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string; quoteId: string }> },
) {
  const access = await getCurrentApiActor();
  if (access.response) return access.response;
  if (access.actor.role !== "AGENT") {
    return NextResponse.json({ error: "Agent access required." }, { status: 403 });
  }

  const { id, quoteId } = await params;
  const agentId = access.actor.id;

  try {
    const quote = await db.quote.findFirst({
      where: {
        ...sentAgentProposalWhere(agentId),
        id: quoteId,
        request: { is: { id, userId: agentId, status: { not: "CANCELLED" } } },
      },
      select: {
        id: true,
        activities: {
          where: sentAgentProposalActivity,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { meta: true },
        },
      },
    });
    const pdfPath = sentAgentProposalPath(quote?.activities[0]?.meta ?? null);
    const pdf = quote && pdfPath ? await readPrivateAgentQuotePdf(pdfPath, quote.id) : null;
    if (!pdf) {
      return NextResponse.json({ error: "Quotation PDF not found." }, { status: 404 });
    }

    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": 'inline; filename="epoch-journeys-quotation.pdf"',
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    console.error("AGENT_REQUEST_PDF_READ_ERROR", error);
    return NextResponse.json({ error: "Unable to load the quotation PDF." }, { status: 500 });
  }
}

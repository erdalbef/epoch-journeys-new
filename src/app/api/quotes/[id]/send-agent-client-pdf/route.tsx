import { NextRequest, NextResponse } from "next/server";
import { createHash } from "node:crypto";
import { Resend } from "resend";

import { getCurrentApiActor } from "@/lib/security/getCurrentApiActor";
import { db } from "@/lib/db";
import { agentProposalDeliveryKind, sentAgentProposalActivity } from "@/lib/quotes/agentProposalDelivery";
import { escapeHtml } from "@/lib/support/notifications";
import { checkQuoteApprovalReadiness } from "@/lib/quotes/approvalReadiness";
import { readPrivateAgentQuotePdf } from "@/lib/storage/agentQuotePdfStorage";

export const runtime = "nodejs";

function getResend(): Resend {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) {
    throw new Error("RESEND_API_KEY is not configured.");
  }
  return new Resend(apiKey);
}

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const access = await getCurrentApiActor();
    if (access.response) return access.response;
    if (access.actor.role !== "ADMIN") {
      return NextResponse.json(
        { ok: false, error: "Unauthorized." },
        { status: 403 }
      );
    }

    if (!process.env.RESEND_API_KEY) {
      return NextResponse.json(
        { ok: false, error: "RESEND_API_KEY is missing." },
        { status: 500 }
      );
    }

    const fromEmail =
      process.env.RESEND_FROM_EMAIL ||
      "Epoch Journeys Quotes <quotes@epochjourneys.com>";

    const { id } = await context.params;

    const quote = await db.quote.findUnique({
      where: { id },
      include: {
        request: { select: { id: true, userId: true, status: true, requestReference: true } },
        activities: {
          where: sentAgentProposalActivity,
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          take: 1,
          select: { id: true },
        },
      },
    });

    if (!quote) {
      return NextResponse.json(
        { ok: false, error: "Quote not found." },
        { status: 404 }
      );
    }

    if (quote.status !== "FINALIZED" && quote.status !== "SENT") {
      return NextResponse.json({ ok: false, error: "Finalize the quotation before sending." }, { status: 400 });
    }
    if (quote.request && (quote.request.status === "CANCELLED" ||
        (quote.agentId && quote.agentId !== quote.request.userId))) {
      return NextResponse.json({
        ok: false,
        error: "This quotation no longer matches an active request for the selected agent.",
      }, { status: 409 });
    }

    const readiness = checkQuoteApprovalReadiness({
      quoteBuilderSummary: quote.quoteBuilderSummary,
      recipientEmail: quote.recipientEmail,
    });
    if (!readiness.ready) {
      return NextResponse.json({
        ok: false,
        error: `Sending blocked: ${readiness.errors.join(" | ")}`,
        issues: readiness.errors,
        warnings: readiness.warnings,
      }, { status: 400 });
    }

    if (!quote.recipientEmail) {
      return NextResponse.json(
        { ok: false, error: "Recipient email is missing." },
        { status: 400 }
      );
    }

    const pdfPath = quote.agentClientPdfUrl;
    if (!pdfPath) {
      return NextResponse.json(
        { ok: false, error: "Agent PDF not generated." },
        { status: 400 }
      );
    }

    // Load the saved PRIVATE snapshot; do not fetch a public URL or
    // regenerate the proposal after it has been approved.
    const pdfBytes = await readPrivateAgentQuotePdf(pdfPath, id);
    if (!pdfBytes) {
      return NextResponse.json(
        { ok: false, error: "Saved agent PDF cannot be loaded. Regenerate it before sending." },
        { status: 404 },
      );
    }
    const pdfBase64 = pdfBytes.toString("base64");

    const recipient = quote.recipientEmail.trim();
    const requestUrl = quote.request && new URL(
      `/b2b/custom-requests/${encodeURIComponent(quote.request.id)}`,
      process.env.NEXT_PUBLIC_APP_URL || process.env.NEXTAUTH_URL || "https://epochjourneys.com",
    );
    const requestLink = requestUrl && quote.request
      ? `<p><a href="${escapeHtml(requestUrl.href)}">Open request ${escapeHtml(quote.request.requestReference)} in My Requests</a></p>`
      : "";
    const attemptKey = createHash("sha256").update(JSON.stringify([
      id, recipient, pdfPath, quote.activities[0]?.id ?? null,
    ])).digest("hex");

    const result = await getResend().emails.send({
      from: fromEmail,
      to: recipient,
      subject: `Travel Proposal - ${
        quote.quoteReference || quote.quoteNumber || "Quote"
      }`,
      html: `
        <p>Dear ${escapeHtml(quote.recipientName || "Partner")},</p>
        <p>Please find attached your Epoch Journeys quotation.</p>
        ${requestLink}
        <p>Kind regards,</p>
        <p>Epoch Journeys</p>
      `,
      attachments: [
        {
          filename: `proposal-${quote.quoteNumber || quote.id}.pdf`,
          content: pdfBase64,
        },
      ],
    }, { idempotencyKey: `epoch-agent-proposal/${attemptKey}` });

    const messageId = result.data?.id;
    if (result.error || !messageId) {
      console.error("RESEND_SEND_ERROR:", result.error);

      return NextResponse.json(
        {
          ok: false,
          error: result.error?.message || "The email provider did not confirm acceptance.",
        },
        { status: 500 }
      );
    }

    try {
      const now = new Date();
      await db.$transaction(async (tx) => {
        const recorded = await tx.quoteActivity.createMany({
          data: {
            id: `agent-proposal-${messageId}`,
            quoteId: id,
            actorId: access.actor.id,
            action: "SENT",
            fromStatus: quote.status,
            message: "Agent quotation email accepted by the email provider.",
            meta: {
              deliveryKind: agentProposalDeliveryKind,
              messageId,
              pdfPath,
              recipientEmail: recipient,
            },
            createdAt: now,
          },
          skipDuplicates: true,
        });
        if (recorded.count === 0) return;

        const updated = await tx.quote.updateMany({
          where: { id, status: { in: ["FINALIZED", "SENT"] } },
          data: { status: "SENT", sentAt: now, sentById: access.actor.id },
        });
        if (updated.count && quote.requestId) {
          await tx.customTourRequest.updateMany({
            where: { id: quote.requestId, status: { in: ["NEW", "IN_REVIEW"] } },
            data: { status: "QUOTED" },
          });
        }
      });
    } catch (error) {
      console.error("AGENT_PROPOSAL_ACCEPTED_BUT_NOT_RECORDED", { id, messageId, error });
      return NextResponse.json({
        ok: false,
        error: "The email provider accepted the quotation, but its sent status could not be recorded. Retry the same send to record it.",
      }, { status: 503 });
    }

    return NextResponse.json({ ok: true, message: "Agent quotation sent.", resendId: messageId });
  } catch (err) {
    console.error("SEND AGENT PDF ERROR:", err);

    return NextResponse.json(
      { ok: false, error: "Failed to send email." },
      { status: 500 }
    );
  }
}
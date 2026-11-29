import { Resend } from "resend";

const RESEND_API_KEY =
  process.env.RESEND_API_KEY;

const FROM_EMAIL =
  "Epoch Journeys <no-reply@epochjourneys.com>";

type EmailAttachment = {
  filename: string;
  content: Buffer;
  contentId?: string;
};

type SendEmailInput = {
  to: string | string[];
  cc?: string | string[];
  bcc?: string | string[];
  replyTo?: string;
  subject: string;
  html: string;
  text?: string;
  attachments?: EmailAttachment[];
};

export async function sendEmail({
  to,
  cc,
  bcc,
  replyTo,
  subject,
  html,
  text,
  attachments,
}: SendEmailInput) {
  if (!RESEND_API_KEY) {
    console.error(
      "Missing RESEND_API_KEY",
    );

    return null;
  }

  try {
    const resend =
      new Resend(
        RESEND_API_KEY,
      );

    const response =
      await resend.emails.send({
        from: FROM_EMAIL,
        to,
        cc,
        bcc,
        replyTo,
        subject,
        html,
        text,
        attachments,
      });

    return response;
  } catch (err) {
    console.error(
      "Email send error:",
      err,
    );

    return null;
  }
}
import { sendInvoiceMail as sendBySmtp } from "./send.js";
import { setting } from "../settings.js";

export type OutgoingMail = {
  to: string;
  subject: string;
  text: string;
  xml: string;
  pdf: Buffer;
  number: string;
};

export type SendResult = {
  sent: boolean;
  provider: "resend" | "smtp" | "none";
  reason?: string;
  id?: string;
};

export function defaultSendingStatus() {
  if (setting("RESEND_API_KEY")) {
    return { provider: "resend" as const, label: "Standardversand", ready: Boolean(setting("RESEND_FROM") || setting("SMTP_FROM")) };
  }
  if (setting("SMTP_HOST")) {
    return { provider: "smtp" as const, label: "Standardversand", ready: true };
  }
  return { provider: "none" as const, label: "Standardversand", ready: false };
}

export async function sendInvoiceMail(input: OutgoingMail): Promise<SendResult> {
  if (setting("RESEND_API_KEY")) return sendByResend(input);
  if (setting("SMTP_HOST")) {
    const result = await sendBySmtp(input);
    return { ...result, provider: result.sent ? "smtp" : "none" };
  }
  return {
    sent: false,
    provider: "none",
    reason: "Standardversand is not configured. The invoice is marked sent and can be downloaded.",
  };
}

async function sendByResend(input: OutgoingMail): Promise<SendResult> {
  const from = setting("RESEND_FROM") || setting("SMTP_FROM");
  if (!from) {
    return { sent: false, provider: "resend", reason: "RESEND_FROM is missing. The invoice was not sent." };
  }
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      authorization: `Bearer ${setting("RESEND_API_KEY")}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      text: input.text,
      attachments: [
        { filename: `${input.number}.xml`, content: Buffer.from(input.xml, "utf8").toString("base64") },
        { filename: `${input.number}.pdf`, content: input.pdf.toString("base64") },
      ],
    }),
  });
  const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
  if (!response.ok) {
    throw new Error(body.message || "Resend rejected the invoice email.");
  }
  return { sent: true, provider: "resend", id: body.id };
}

// A short text mail without attachments, for example the link to set a new password.
export async function sendTextMail(input: { to: string; subject: string; text: string; replyTo?: string }): Promise<SendResult> {
  if (setting("RESEND_API_KEY")) {
    const from = setting("RESEND_FROM") || setting("SMTP_FROM");
    if (!from) return { sent: false, provider: "resend", reason: "RESEND_FROM is missing." };
    const response = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { authorization: `Bearer ${setting("RESEND_API_KEY")}`, "content-type": "application/json" },
      body: JSON.stringify({ from, to: [input.to], subject: input.subject, text: input.text, reply_to: input.replyTo }),
    });
    const body = (await response.json().catch(() => ({}))) as { id?: string; message?: string };
    return response.ok ? { sent: true, provider: "resend", id: body.id } : { sent: false, provider: "resend", reason: body.message };
  }
  if (setting("SMTP_HOST")) {
    const { default: nodemailer } = await import("nodemailer");
    const transporter = nodemailer.createTransport({
      host: setting("SMTP_HOST"),
      port: Number(setting("SMTP_PORT") ?? 587),
      secure: setting("SMTP_SECURE") === "1",
      auth: setting("SMTP_USER") ? { user: setting("SMTP_USER"), pass: setting("SMTP_PASS") ?? "" } : undefined,
    });
    await transporter.sendMail({ from: setting("SMTP_FROM") ?? "invoices@localhost", to: input.to, subject: input.subject, text: input.text, replyTo: input.replyTo });
    return { sent: true, provider: "smtp" };
  }
  return { sent: false, provider: "none", reason: "Standardversand is not configured." };
}

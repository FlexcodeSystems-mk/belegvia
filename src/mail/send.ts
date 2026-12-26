import nodemailer from "nodemailer";
import { setting } from "../settings.js";

export async function sendInvoiceMail(input: {
  to: string;
  subject: string;
  text: string;
  xml: string;
  pdf: Buffer;
  number: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const host = setting("SMTP_HOST");
  if (!host) {
    return { sent: false, reason: "SMTP is not configured. The invoice is marked sent and can be downloaded." };
  }

  const transporter = nodemailer.createTransport({
    host,
    port: Number(setting("SMTP_PORT") ?? 587),
    secure: setting("SMTP_SECURE") === "1",
    auth: setting("SMTP_USER")
      ? { user: setting("SMTP_USER"), pass: setting("SMTP_PASS") ?? "" }
      : undefined,
  });

  await transporter.sendMail({
    from: setting("SMTP_FROM") ?? "invoices@localhost",
    to: input.to,
    subject: input.subject,
    text: input.text,
    attachments: [
      { filename: `${input.number}.xml`, content: input.xml, contentType: "application/xml" },
      { filename: `${input.number}.pdf`, content: input.pdf, contentType: "application/pdf" },
    ],
  });
  return { sent: true };
}

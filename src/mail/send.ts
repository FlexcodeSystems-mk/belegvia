import nodemailer from "nodemailer";

export async function sendInvoiceMail(input: {
  to: string;
  subject: string;
  text: string;
  xml: string;
  pdf: Buffer;
  number: string;
}): Promise<{ sent: boolean; reason?: string }> {
  const host = process.env.SMTP_HOST;
  if (!host) {
    return { sent: false, reason: "SMTP is not configured. The invoice is marked sent and can be downloaded." };
  }

  const transporter = nodemailer.createTransport({
    host,
    port: Number(process.env.SMTP_PORT ?? 587),
    secure: process.env.SMTP_SECURE === "1",
    auth: process.env.SMTP_USER
      ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS ?? "" }
      : undefined,
  });

  await transporter.sendMail({
    from: process.env.SMTP_FROM ?? "invoices@localhost",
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

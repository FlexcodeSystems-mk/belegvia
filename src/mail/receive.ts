import { simpleParser } from "mailparser";
import { extractXmlFromPdf } from "../pdf/invoice-pdf.js";

export type ReceivedMail = {
  from: string;
  to: string;
  subject: string;
  xml?: string;
  pdf?: Buffer;
  text: string;
};

export async function parseIncomingMail(raw: Buffer | string): Promise<ReceivedMail> {
  // Only headers and attachments are used. The mail body is never turned into HTML or text here,
  // so a hostile body cannot keep the parser busy.
  const parsed = await simpleParser(raw, { skipHtmlToText: true, skipTextToHtml: true, skipTextLinks: true });
  const attachments = parsed.attachments ?? [];
  let xml: string | undefined;
  let pdf: Buffer | undefined;

  for (const attachment of attachments) {
    const name = attachment.filename?.toLowerCase() ?? "";
    const content = attachment.content;
    if (name.endsWith(".xml") || attachment.contentType.includes("xml")) {
      xml = content.toString("utf8");
    } else if (name.endsWith(".pdf") || attachment.contentType === "application/pdf") {
      pdf = content;
      xml ??= extractXmlFromPdf(content);
    }
  }

  return {
    from: addressText(parsed.from),
    to: addressText(parsed.to),
    subject: parsed.subject ?? "",
    xml,
    pdf,
    text: parsed.text ?? "",
  };
}

function addressText(value: { text?: string } | Array<{ text?: string }> | undefined): string {
  if (!value) return "";
  if (Array.isArray(value)) return value.map((item) => item.text ?? "").filter(Boolean).join(", ");
  return value.text ?? "";
}

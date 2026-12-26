import type { FastifyInstance } from "fastify";
import { renderCertificate } from "../../pdf/certificate.js";
import { secondValidatorReady } from "../../validation/second.js";
import { giroCodePayload, giroCodePng } from "../../engine/girocode.js";
import { germanDate, germanMoney, type Invoice, type InvoiceProfile } from "../../engine/invoice.js";
import { sendTextMail } from "../../mail/sending.js";
import { convertInvoiceXml, writeInvoiceXml, type XmlFormat } from "../../engine/xml.js";
import { sendInvoiceMail } from "../../mail/sending.js";
import { writeInvoicePdf } from "../../pdf/invoice-pdf.js";
import { invoiceTotals } from "../../engine/invoice.js";
import { notify, sessionFrom, type AppContext } from "../context.js";

function invoiceMailText(invoice: Invoice) {
  const gross = germanMoney(invoiceTotals(invoice).payable);
  return [
    "Guten Tag,",
    "",
    `anbei erhalten Sie die Rechnung ${invoice.number} über ${gross} ${invoice.currency}.`,
    invoice.dueDate ? `Der Betrag ist fällig am ${germanDate(invoice.dueDate)}.` : "",
    invoice.iban ? `IBAN ${invoice.iban}` : "",
    "",
    "Mit freundlichen Grüßen",
    invoice.seller.name,
  ].filter((line, index, lines) => line || lines[index - 1]).join("\n");
}

// An invoice number as part of a file name in a download header: letters, digits, dot, dash and underscore only.
// A received invoice carries whatever number the supplier wrote.
export function fileNamePart(value: string | undefined, fallback: string): string {
  const clean = String(value ?? "").replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 80);
  return clean || fallback.replace(/[^A-Za-z0-9._-]+/g, "_");
}

export function registerInvoiceRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/invoices", async (request) => {
    const session = sessionFrom(ctx, request);
    const invoice = ctx.store.completeSeller(session, request.body as Invoice);
    const format: XmlFormat = invoice.profile === "xrechnung" ? "ubl" : "cii";
    const saved = await ctx.store.saveInvoice(session, invoice, writeInvoiceXml(invoice, format), { format, direction: "outgoing" });
    const stored = ctx.hooks.invoiceSaved?.(session, saved, request.body) ?? saved;
    await notify(ctx, session, "invoice.saved", { id: stored.id, number: stored.invoice.number });
    return stored;
  });

  app.get("/invoices", async (request) => ctx.store.listInvoices(sessionFrom(ctx, request)));

  // The check light of the entry form: the findings for what is typed, nothing is saved.
  app.post("/invoices/check", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { invoice?: Invoice; id?: string; official?: boolean };
    if (!body?.invoice) throw new Error("An invoice is required.");
    return ctx.store.checkDraft(session, body.invoice, body.id, body.official === true);
  });

  app.post("/invoices/preview", async (request, reply) => {
    const session = sessionFrom(ctx, request);
    const invoice = ctx.store.completeSeller(session, request.body as Invoice);
    const pdf = await writeInvoicePdf(invoice, writeInvoiceXml(invoice, "cii"), ctx.store.documentInfo(session));
    reply.header("content-type", "application/pdf");
    reply.header("content-disposition", "inline; filename=\"vorschau.pdf\"");
    return pdf;
  });

  app.get("/invoices/next-number", async (request) => {
    const kind = (request.query as { kind?: "invoice" | "credit" | "correction" | "quote" | "partial" }).kind ?? "invoice";
    return { number: ctx.store.nextInvoiceNumber(sessionFrom(ctx, request), kind) };
  });

  app.get("/invoices/:id", async (request) => {
    return ctx.store.getInvoice(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  app.get("/invoices/:id/readiness", async (request) => {
    return ctx.store.invoiceReadiness(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  app.get("/invoices/:id/attachments/:index", async (request, reply) => {
    const params = request.params as { id: string; index: string };
    const file = ctx.store.getAttachment(sessionFrom(ctx, request), params.id, Number(params.index));
    reply.header("content-type", file.mime || "application/octet-stream");
    reply.header("content-disposition", `attachment; filename="${file.name.replace(/[^\w. -]+/g, "_")}"`);
    reply.header("x-content-type-options", "nosniff");
    return file.content;
  });

  // The receiving side at a glance: what waits for which step.
  app.get("/inbox", async (request) => ctx.store.inbox(sessionFrom(ctx, request)));

  app.post("/invoices/bulk/approve", async (request) => {
    const session = sessionFrom(ctx, request);
    const ids = (request.body as { ids?: unknown } | undefined)?.ids;
    if (!Array.isArray(ids) || !ids.length) throw new Error("Choose at least one invoice.");
    return ctx.store.bulkApprove(session, ids.map(String));
  });

  app.post("/invoices/:id/notes", async (request) => {
    return ctx.store.addNote(sessionFrom(ctx, request), (request.params as { id: string }).id, String((request.body as { text?: string }).text ?? ""));
  });

  app.post("/invoices/:id/notes/pin", async (request) => {
    const body = (request.body ?? {}) as { at?: string; pinned?: boolean };
    return ctx.store.pinNote(sessionFrom(ctx, request), (request.params as { id: string }).id, String(body.at ?? ""), Boolean(body.pinned));
  });

  // A mail to the business partner about this document. It goes to the address on the invoice and is kept in the archive.
  app.post("/invoices/:id/messages", async (request) => {
    const session = sessionFrom(ctx, request);
    const id = (request.params as { id: string }).id;
    const body = (request.body ?? {}) as { subject?: string; text?: string };
    const mail = ctx.store.messageDraft(session, id, body.subject ?? "", body.text ?? "");
    const result = await sendTextMail({ to: mail.to, subject: mail.subject, text: `${mail.text}\n\n-- \n${mail.company}`, replyTo: mail.replyTo });
    if (!result.sent) throw new Error(result.provider === "none" ? "This server has no mail service yet. The message was not sent." : (result.reason ?? "The mail could not be sent."));
    return ctx.store.recordMessage(session, id, mail);
  });

  app.get("/invoices/:id/assessment", async (request) => {
    return ctx.store.assessment(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  app.get("/invoices/:id/timeline", async (request) => {
    return ctx.store.timeline(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  // The check certificate as a PDF: what was checked, when, with which rules, and the result.
  app.get("/invoices/:id/certificate", async (request, reply) => {
    const language = (request.query as { lang?: string }).lang === "en" ? "en" : "de";
    const data = ctx.store.certificateData(sessionFrom(ctx, request), (request.params as { id: string }).id, language);
    const pdf = await renderCertificate(data);
    return reply.type("application/pdf").header("content-disposition", `attachment; filename="pruefnachweis-${(data.number || "rechnung").replace(/[^\w.-]+/g, "_")}.pdf"`).send(pdf);
  });

  app.post("/invoices/:id/second-opinion", async (request) => {
    if (!secondValidatorReady()) throw new Error("The second validator is not installed on this server.");
    return ctx.store.secondOpinionFor(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  app.get("/invoices/:id/history", async (request) => {
    return ctx.store.invoiceHistory(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  app.post("/invoices/:id", async (request) => {
    const session = sessionFrom(ctx, request);
    const invoice = ctx.store.completeSeller(session, request.body as Invoice);
    const format: XmlFormat = invoice.profile === "xrechnung" ? "ubl" : "cii";
    const updated = await ctx.store.updateDraft(session, (request.params as { id: string }).id, invoice, writeInvoiceXml(invoice, format));
    return ctx.hooks.invoiceSaved?.(session, updated, request.body) ?? updated;
  });

  app.post("/invoices/:id/paid", async (request) => {
    const amount = (request.body as { amount?: number } | undefined)?.amount;
    const id = (request.params as { id: string }).id;
    if (amount == null) return ctx.store.markPaid(sessionFrom(ctx, request), id);
    return ctx.store.recordPayment(sessionFrom(ctx, request), id, amount, "manual");
  });

  app.post("/invoices/:id/follow-up", async (request) => {
    const session = sessionFrom(ctx, request);
    const kind = (request.body as { kind?: "credit" | "correction" }).kind;
    if (kind !== "credit" && kind !== "correction") throw new Error("Choose a credit note or a correction.");
    const invoice = ctx.store.createFollowUp(session, (request.params as { id: string }).id, kind);
    const format = invoice.profile === "xrechnung" ? "ubl" : "cii";
    return ctx.store.saveInvoice(session, invoice, writeInvoiceXml(invoice, format), { format, direction: "outgoing" });
  });

  // A final invoice that deducts what was paid on the chosen partial invoices. Saved as a draft to complete.
  app.post("/invoices/final", async (request) => {
    const session = sessionFrom(ctx, request);
    const ids = (request.body as { partialIds?: string[] }).partialIds;
    const invoice = ctx.store.createFinalInvoice(session, Array.isArray(ids) ? ids.map(String) : []);
    return ctx.store.saveInvoice(session, invoice, writeInvoiceXml(invoice, "cii"), { format: "cii", direction: "outgoing" });
  });

  // The reply to the supplier, to read before anything is sent.
  app.post("/invoices/:id/reject/preview", async (request) => {
    const session = sessionFrom(ctx, request);
    return ctx.store.rejectionText(session, (request.params as { id: string }).id, (request.body as { reason?: string }).reason ?? "");
  });

  app.post("/invoices/:id/reject", async (request) => {
    const session = sessionFrom(ctx, request);
    const id = (request.params as { id: string }).id;
    const body = request.body as { reason?: string; notify?: boolean };
    const mail = ctx.store.rejectionText(session, id, body.reason ?? "");
    // Reject first, so a wrong status stops the request before a mail leaves.
    if (body.notify) ctx.store.assertEmailConfirmed(session);
    let stored = ctx.store.rejectInvoice(session, id, body.reason ?? "");
    let sent: { ok: boolean; error?: string } | undefined;
    if (body.notify) {
      if (!mail.to) {
        sent = { ok: false, error: "The invoice names no email address of the supplier." };
      } else {
        try {
          const result = await sendTextMail({ to: mail.to, subject: mail.subject, text: mail.text });
          sent = { ok: result.sent, error: result.sent ? undefined : (result.reason ?? "The mail could not be sent.") };
          if (sent.ok) stored = ctx.store.rejectInvoice(session, id, body.reason ?? "", mail.to);
        } catch (error) {
          sent = { ok: false, error: error instanceof Error ? error.message : "The mail could not be sent." };
        }
      }
    }
    return { invoice: stored, mail: { ...mail, sent } };
  });

  app.post("/invoices/:id/confirm", async (request) => {
    const session = sessionFrom(ctx, request);
    const invoice = request.body as Invoice;
    const format: XmlFormat = invoice.profile === "xrechnung" ? "ubl" : "cii";
    const confirmed = await ctx.store.confirmInvoice(session, (request.params as { id: string }).id, invoice, writeInvoiceXml(invoice, format));
    if (confirmed.direction === "incoming") ctx.store.rememberSupplier(session, confirmed.invoice.seller);
    return confirmed;
  });

  app.post("/invoices/:id/approve", async (request) => {
    const session = sessionFrom(ctx, request);
    const approved = await ctx.store.approveInvoice(session, (request.params as { id: string }).id);
    await notify(ctx, session, "invoice.approved", { id: approved.id, number: approved.invoice.number });
    return approved;
  });

  app.post("/invoices/:id/send", async (request) => {
    const session = sessionFrom(ctx, request);
    ctx.store.assertEmailConfirmed(session);
    const stored = await ctx.store.assertOutgoingAccepted(session, (request.params as { id: string }).id);
    const body = (request.body ?? {}) as { to?: string };
    const pdf = await writeInvoicePdf(stored.invoice, stored.xml, ctx.store.documentInfo(session));
    const mail = body.to
      ? await sendInvoiceMail({
          to: body.to,
          subject: `Rechnung ${stored.invoice.number}`,
          text: invoiceMailText(stored.invoice),
          xml: stored.xml,
          pdf,
          number: stored.invoice.number,
        })
      : { sent: false, provider: "none" as const, reason: "No recipient email was given. The invoice is marked sent and can be downloaded." };
    if (body.to && !mail.sent && mail.provider !== "none") {
      throw new Error(mail.reason || "The invoice email was not sent.");
    }
    const sent = await ctx.store.markSent(session, stored.id);
    ctx.store.recordMail(session, sent.id, {
      id: mail.id,
      provider: mail.provider,
      status: mail.sent ? "sent" : "not-sent",
      to: body.to,
    });
    await notify(ctx, session, "invoice.sent", { id: sent.id, number: sent.invoice.number });
    return { invoice: ctx.store.getInvoice(session, sent.id), mail };
  });

  app.get("/invoices/:id/xml", async (request, reply) => {
    const stored = ctx.store.getInvoice(sessionFrom(ctx, request), (request.params as { id: string }).id);
    const query = request.query as { format?: XmlFormat; profile?: InvoiceProfile };
    const format = query.format === "ubl" || query.format === "cii" ? query.format : stored.format === "ubl" ? "ubl" : "cii";
    const source = stored.xml.includes("CrossIndustryInvoice") || stored.xml.includes("<Invoice")
      ? stored.xml
      : writeInvoiceXml(stored.invoice, "cii");
    const xml = convertInvoiceXml(source, format, query.profile);
    reply.header("content-type", "application/xml; charset=utf-8");
    const suffix = query.profile === "xrechnung" ? "-xrechnung" : "";
    reply.header("content-disposition", `attachment; filename="${fileNamePart(stored.invoice.number, stored.id)}${suffix}.xml"`);
    return xml;
  });

  app.get("/invoices/:id/pdf", async (request, reply) => {
    const stored = ctx.store.getInvoice(sessionFrom(ctx, request), (request.params as { id: string }).id);
    const pdf = await writeInvoicePdf(stored.invoice, stored.xml || writeInvoiceXml(stored.invoice, "cii"), ctx.store.documentInfo(sessionFrom(ctx, request)));
    reply.header("content-type", "application/pdf");
    reply.header("content-disposition", `${(request.query as { inline?: string }).inline === "1" ? "inline" : "attachment"}; filename="${fileNamePart(stored.invoice.number, stored.id)}.pdf"`);
    return pdf;
  });

  // The file exactly as it was received, for example the supplier's PDF.
  app.get("/invoices/:id/original", async (request, reply) => {
    const original = ctx.store.originalFile(sessionFrom(ctx, request), (request.params as { id: string }).id);
    reply.header("content-type", original.mime === "application/pdf" ? "application/pdf" : "application/octet-stream");
    reply.header("content-disposition", `attachment; filename="${fileNamePart(original.name, "original")}"`);
    return original.content;
  });

  app.get("/invoices/:id/girocode", async (request, reply) => {
    const stored = ctx.store.getInvoice(sessionFrom(ctx, request), (request.params as { id: string }).id);
    if ((request.query as { format?: string }).format === "png") {
      reply.header("content-type", "image/png");
      reply.header("content-disposition", `attachment; filename="${fileNamePart(stored.invoice.number, stored.id)}-girocode.png"`);
      return giroCodePng(stored.invoice);
    }
    return { payload: giroCodePayload(stored.invoice) };
  });

  app.delete("/invoices/:id", async (request) => {
    sessionFrom(ctx, request);
    throw new Error("Invoices cannot be deleted.");
  });
}

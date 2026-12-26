import type { FastifyInstance } from "fastify";
import type { Invoice } from "../../engine/invoice.js";
import { writeInvoiceXml } from "../../engine/xml.js";
import { renderPaper } from "../../pdf/document-pdf.js";
import { sessionFrom, type AppContext } from "../context.js";

export function registerDocumentRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/quotes", async (request) => ctx.store.listQuotes(sessionFrom(ctx, request)));

  app.post("/quotes", async (request) => {
    const body = request.body as Invoice & { id?: string; validUntil?: string };
    return ctx.store.saveQuote(sessionFrom(ctx, request), body, body.id, body.validUntil);
  });

  app.post("/quotes/:id/accept", async (request) => {
    const session = sessionFrom(ctx, request);
    const quote = ctx.store.listQuotes(session).find((item) => item.id === (request.params as { id: string }).id);
    if (!quote) throw new Error("Quote not found.");
    return ctx.store.acceptQuote(session, quote.id, writeInvoiceXml({ ...quote.invoice, kind: "invoice", typeCode: "380" }, "cii"));
  });

  // The quote as a PDF, or the same content as an order confirmation.
  app.get("/quotes/:id/pdf", async (request, reply) => {
    const session = sessionFrom(ctx, request);
    const quote = ctx.store.listQuotes(session).find((item) => item.id === (request.params as { id: string }).id);
    if (!quote) throw new Error("Quote not found.");
    const kind = (request.query as { as?: string }).as === "order" ? "order" : "quote";
    const pdf = await renderPaper(kind, quote.invoice, { number: quote.number, validUntil: quote.validUntil });
    return reply.type("application/pdf").header("content-disposition", `inline; filename="${kind === "order" ? "Auftragsbestaetigung" : "Angebot"}-${quote.number.replace(/[^\w.-]+/g, "_")}.pdf"`).send(pdf);
  });

  // The delivery note for an invoice: the same lines without prices, with a line for the signature.
  app.get("/invoices/:id/delivery-note", async (request, reply) => {
    const stored = ctx.store.getInvoice(sessionFrom(ctx, request), (request.params as { id: string }).id);
    if (stored.direction !== "outgoing") throw new Error("A delivery note belongs to an outgoing invoice.");
    const pdf = await renderPaper("delivery", stored.invoice, { number: stored.invoice.number });
    return reply.type("application/pdf").header("content-disposition", `inline; filename="Lieferschein-${(stored.invoice.number ?? "").replace(/[^\w.-]+/g, "_")}.pdf"`).send(pdf);
  });

  app.post("/quotes/:id/send", async (request) => {
    return ctx.store.sendQuote(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

}

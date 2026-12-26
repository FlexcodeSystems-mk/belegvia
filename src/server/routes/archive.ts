import type { FastifyInstance } from "fastify";
import { readInvoiceCsv, writeInvoiceCsv } from "../../connectors/csv.js";
import { writeInvoiceXml } from "../../engine/xml.js";
import { sessionFrom, type AppContext } from "../context.js";

export function registerArchiveRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/archive/export", async (request) => ctx.store.archiveExport(sessionFrom(ctx, request)));
  app.get("/archive/verify", async (request) => ctx.store.verifyTenantArchive(sessionFrom(ctx, request)));

  app.get("/archive/procedure", async (request) => {
    sessionFrom(ctx, request);
    return {
      title: "Verfahrensdokumentation Archiv",
      text: "Jede Rechnung wird mit ihrem Inhalt in einer Hash-Kette gespeichert. Ein Eintrag nennt Zeitpunkt, Benutzer und Prüfsumme. Rechnungen werden nicht gelöscht. Der Prüfexport enthält die Kette und die gespeicherten Dateien. Die Aufbewahrung richtet sich nach der eingestellten Jahreszahl.",
    };
  });

  app.get("/export/csv", async (request, reply) => {
    const session = sessionFrom(ctx, request);
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", 'attachment; filename="invoices.csv"');
    return writeInvoiceCsv(ctx.store.listInvoices(session).map((item) => item.invoice));
  });

  app.post("/import/csv", async (request) => {
    const session = sessionFrom(ctx, request);
    ctx.store.assertRole(session, ["owner", "creator"]);
    const body = request.body as { csv?: string } | string;
    const csv = typeof body === "string" ? body : body.csv;
    if (!csv) throw new Error("CSV content is required.");
    const saved = [];
    for (const invoice of readInvoiceCsv(csv)) {
      saved.push(await ctx.store.saveInvoice(session, invoice, writeInvoiceXml(invoice, "cii"), { format: "cii", direction: "outgoing" }));
    }
    return saved;
  });
}

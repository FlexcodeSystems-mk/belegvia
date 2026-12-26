import type { FastifyInstance } from "fastify";
import { secondValidatorReady } from "../../validation/second.js";
import type { Customer, PriceList, Product, PurchaseOrder, TimeEntry } from "../../tenant/store.js";
import { ecbRate } from "../../connectors/ecb.js";
import { latestRulesRelease, officialValidatorReady, validatorVersions } from "../../validation/official.js";
import { sessionFrom, type AppContext } from "../context.js";

export function registerMasterRoutes(app: FastifyInstance, ctx: AppContext) {
  // Hours worked, to be invoiced later.
  app.get("/time-entries", async (request) => ctx.store.listTimeEntries(sessionFrom(ctx, request)));
  app.post("/time-entries", async (request) => ctx.store.saveTimeEntry(sessionFrom(ctx, request), request.body as Partial<TimeEntry>));
  app.delete("/time-entries/:id", async (request) => ctx.store.deleteTimeEntry(sessionFrom(ctx, request), (request.params as { id: string }).id));
  app.post("/time-entries/invoice", async (request) => {
    const body = request.body as { customerId?: string; ids?: string[] };
    return ctx.store.invoiceTimeEntries(sessionFrom(ctx, request), String(body.customerId ?? ""), Array.isArray(body.ids) ? body.ids.map(String) : undefined);
  });

  // Price lists and the price a customer gets for a product.
  app.get("/price-lists", async (request) => ctx.store.listPriceLists(sessionFrom(ctx, request)));
  app.post("/price-lists", async (request) => ctx.store.savePriceList(sessionFrom(ctx, request), request.body as Partial<PriceList>));
  app.delete("/price-lists/:id", async (request) => ctx.store.deletePriceList(sessionFrom(ctx, request), (request.params as { id: string }).id));
  app.get("/price", async (request) => {
    const query = request.query as { customerId?: string; productId?: string };
    return ctx.store.priceFor(sessionFrom(ctx, request), query.customerId || undefined, String(query.productId ?? ""));
  });

  // Purchase orders, compared with the bills that name them.
  app.get("/purchase-orders", async (request) => ctx.store.listPurchaseOrders(sessionFrom(ctx, request)));
  app.post("/purchase-orders", async (request) => ctx.store.savePurchaseOrder(sessionFrom(ctx, request), request.body as Partial<PurchaseOrder>));
  app.delete("/purchase-orders/:id", async (request) => ctx.store.deletePurchaseOrder(sessionFrom(ctx, request), (request.params as { id: string }).id));

  // Reports: what was invoiced by month, customer, product and tax rate. Numbers that are missing in the series.
  app.get("/reports/sales", async (request, reply) => {
    const query = request.query as { year?: string; format?: string };
    const year = /^\d{4}$/.test(query.year ?? "") ? Number(query.year) : new Date().getFullYear();
    const report = ctx.store.salesReport(sessionFrom(ctx, request), year);
    if (query.format !== "csv") return report;
    const cell = (value: unknown) => `"${String(value ?? "").replace(/"/g, '""')}"`;
    const number = (value: number) => value.toFixed(2).replace(".", ",");
    const rows: unknown[][] = [
      ["Monat", "Rechnungen", "Netto EUR", "Umsatzsteuer EUR", "Brutto EUR"], ...report.months.map((row) => [row.month, row.count, number(row.net), number(row.vat), number(row.gross)]),
      ["Summe", report.total.count, number(report.total.net), number(report.total.vat), number(report.total.gross)],
      [], ["Kunde", "Rechnungen", "Netto EUR"], ...report.customers.map((row) => [row.name, row.count, number(row.net)]),
      [], ["Leistung", "Menge", "Netto EUR"], ...report.products.map((row) => [row.name, row.quantity, number(row.net)]),
      [], ["Steuerart", "Satz", "Netto EUR", "Umsatzsteuer EUR"], ...report.taxes.map((row) => [row.category, row.rate, number(row.net), number(row.vat)]),
    ];
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="Umsatz_${year}.csv"`);
    return `\uFEFF${rows.map((row) => row.map(cell).join(";")).join("\r\n")}`;
  });
  app.get("/reports/number-gaps", async (request) => ctx.store.numberGaps(sessionFrom(ctx, request)));

  // The euro reference rate of the European Central Bank for a currency and a day (or the last day before it).
  app.get("/rates/:currency", async (request) => {
    sessionFrom(ctx, request);
    const currency = String((request.params as { currency: string }).currency).toUpperCase();
    const date = String((request.query as { date?: string }).date ?? "");
    return ecbRate(currency, /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : new Date().toISOString().slice(0, 10));
  });

  app.get("/customers", async (request) => {
    const query = String((request.query as { q?: string }).q ?? "");
    return ctx.store.listCustomers(sessionFrom(ctx, request), query);
  });

  app.post("/customers", async (request) => {
    return ctx.store.saveCustomer(sessionFrom(ctx, request), request.body as Omit<Customer, "id" | "tenantId"> & { id?: string });
  });

  app.delete("/customers/:id", async (request) => {
    return ctx.store.deleteCustomer(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  app.get("/products", async (request) => {
    const query = String((request.query as { q?: string }).q ?? "");
    return ctx.store.listProducts(sessionFrom(ctx, request), query);
  });

  app.post("/products", async (request) => {
    return ctx.store.saveProduct(sessionFrom(ctx, request), request.body as Omit<Product, "id" | "tenantId"> & { id?: string });
  });

  app.delete("/products/:id", async (request) => {
    return ctx.store.deleteProduct(sessionFrom(ctx, request), (request.params as { id: string }).id);
  });

  // Import from a CSV file of another tool. With dryRun the file is only read and counted.
  app.post("/import/contacts", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { csv?: string; dryRun?: boolean };
    if (!body?.csv) throw new Error("CSV content is required.");
    return ctx.store.importContacts(session, body.csv, body.dryRun === true);
  });

  app.post("/import/products", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { csv?: string; dryRun?: boolean };
    if (!body?.csv) throw new Error("CSV content is required.");
    return ctx.store.importProducts(session, body.csv, body.dryRun === true);
  });

  // Which checker and rule set are installed. With check=1 the publisher is asked for a newer rule release.
  app.get("/validator/status", async (request) => {
    sessionFrom(ctx, request);
    const versions = validatorVersions();
    const result: Record<string, unknown> = { ready: officialValidatorReady(), validator: versions.validator, rules: versions.rules, rulesRelease: versions.rulesRelease, second: secondValidatorReady(), publicCheck: process.env.PUBLIC_CHECKER === "1" };
    if ((request.query as { check?: string }).check === "1") {
      const latest = await latestRulesRelease();
      result.latest = latest ?? null;
      result.updateAvailable = latest ? latest > versions.rulesRelease : null;
    }
    return result;
  });

  app.get("/dashboard", async (request) => ctx.store.dashboard(sessionFrom(ctx, request)));

  app.get("/payments/open", async (request) => ctx.store.listOpenItems(sessionFrom(ctx, request)));

}

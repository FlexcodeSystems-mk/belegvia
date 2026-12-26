// Writes the API description (OpenAPI 3.1) from the routes the server really has.
// Run: npm run openapi          The result is docs/openapi.json (and the hosted edition's own file if present).
// The description lists every path with its method, a one-line purpose and how to sign in.
// It does not yet describe each request and response field.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
process.chdir(root);
const { buildApp } = await import("../src/server/app.ts");
const { TenantStore } = await import("../src/tenant/store.ts");
const { stopOfficialValidator } = await import("../src/validation/official.ts");

const SUMMARY = {
  "POST /tenants": "Create a company and its first user (sign-up)",
  "POST /login": "Sign in with email and password; returns a session token",
  "POST /logout": "End the session",
  "GET /session": "Who is signed in, the company and the setup state",
  "POST /email/confirm": "Confirm the email address with the code from the mail",
  "POST /email/confirm/resend": "Send the confirmation mail again",
  "POST /password/reset-request": "Send a mail with a link for a new password",
  "POST /password/reset": "Set a new password with the code from the mail",
  "GET /invoices": "List all invoices of the company",
  "POST /invoices": "Create an invoice draft; it is checked at once",
  "GET /invoices/next-number": "The next free number for a document kind",
  "POST /invoices/:id": "Change a draft",
  "POST /invoices/:id/approve": "Approve an invoice",
  "POST /invoices/:id/send": "Send an approved invoice by mail",
  "POST /invoices/:id/paid": "Record a payment",
  "POST /invoices/:id/follow-up": "Create a credit note or a correction for an invoice",
  "POST /invoices/final": "Create a final invoice that deducts partial invoices",
  "POST /invoices/:id/reject": "Reject a received invoice, optionally with a mail to the supplier",
  "POST /invoices/:id/reject/preview": "The text of the reply to the supplier",
  "GET /invoices/:id/xml": "The invoice as XML, optionally converted to another format or profile",
  "GET /invoices/:id/pdf": "The invoice as PDF/A-3 with the XML inside",
  "GET /invoices/:id/original": "The file as it was received",
  "GET /invoices/:id/attachments/:index": "A file attached to the invoice",
  "GET /invoices/:id/history": "Everything that happened to the invoice",
  "POST /receive/upload": "Receive an invoice file (XML or PDF)",
  "GET /customers": "List contacts",
  "POST /customers": "Create or change a contact",
  "GET /products": "List products",
  "POST /products": "Create or change a product",
  "POST /import/contacts": "Import contacts from CSV; dryRun only counts",
  "POST /import/products": "Import products from CSV; dryRun only counts",
  "GET /dashboard": "Figures and notices for the start page",
  "GET /payments/open": "Open items",
  "GET /archive/verify": "Check the archive log (hash chain)",
  "GET /archive/export": "The archive log and files as JSON",
  "GET /export/csv": "All invoices as CSV",
  "GET /validator/status": "Installed checker and rule versions; check=1 asks for a newer release",
  "GET /edition": "Which edition this server runs and which features it has",
  "GET /health": "Is the server up",
  "GET /export/datev": "DATEV booking batch (EXTF) for a year",
  "GET /export/audit": "Tax audit package for a year as ZIP",
  "GET /export/procedure": "Procedure documentation as a page",
  "POST /invoices/:id/approval-request": "Ask an approver by mail",
  "GET /approval/:token": "The invoice behind an approval link",
  "POST /approval/:token": "Approve or decline through an approval link",
};
const PUBLIC = new Set(["POST /tenants", "POST /login", "GET /health", "GET /edition", "GET /signup-status", "POST /email/confirm", "POST /password/reset-request", "POST /password/reset", "POST /invites/accept", "GET /approval/:token", "POST /approval/:token", "GET /approval/:token/pdf", "GET /.well-known/security.txt"]);

function describe(routes, title, skip = new Set()) {
  const paths = {};
  for (const { method, url } of routes) {
    const key = `${method} ${url}`;
    if (skip.has(key) || url === "/*" || url === "/" || /\.(html|js|css|svg|png)$/.test(url)) continue;
    const openPath = url.replace(/:(\w+)/g, "{$1}");
    const tag = url.split("/")[1]?.replace(/^\./, "") || "general";
    const names = [...url.matchAll(/:(\w+)/g)].map((match) => match[1]);
    (paths[openPath] ??= {})[method.toLowerCase()] = {
      tags: [tag],
      summary: SUMMARY[key] ?? `${method} ${url}`,
      ...(names.length ? { parameters: names.map((name) => ({ name, in: "path", required: true, schema: { type: "string" } })) } : {}),
      ...(PUBLIC.has(key) ? { security: [] } : {}),
      ...(["POST", "PUT", "PATCH"].includes(method) ? { requestBody: { content: { "application/json": { schema: { type: "object" } } } } } : {}),
      responses: { 200: { description: "OK" }, 400: { description: "The request was refused; the body names the reason in the field error" }, 401: { description: "Not signed in" } },
    };
  }
  return {
    openapi: "3.1.0",
    info: { title, version: JSON.parse(readFileSync(path.join(root, "package.json"), "utf8")).version, description: "Every path of the server with its purpose. Sign in with POST /login and send the token as a bearer token. Request and response fields are not described yet." },
    components: { securitySchemes: { session: { type: "http", scheme: "bearer" } } },
    security: [{ session: [] }],
    paths: Object.fromEntries(Object.entries(paths).sort(([a], [b]) => a.localeCompare(b))),
  };
}

const core = await buildApp(new TenantStore());
await core.ready();
const coreRoutes = core.routeList;
mkdirSync(path.join(root, "docs"), { recursive: true });
writeFileSync(path.join(root, "docs", "openapi.json"), `${JSON.stringify(describe(coreRoutes, "Belegvia Community API"), null, 2)}\n`);
console.log(`docs/openapi.json: ${coreRoutes.length} routes`);

// The hosted edition, where present, writes its own file with the paths it adds.
const addOn = path.join(root, "enterprise", "scripts", "write-openapi-cloud.mjs");
if (existsSync(addOn)) await (await import(pathToFileURL(addOn).href)).default(describe, coreRoutes, root);
await stopOfficialValidator();
process.exit(0);

import Fastify from "fastify";
import multipart from "@fastify/multipart";
import fastifyStatic from "@fastify/static";
import { readFileSync } from "node:fs";
import path from "node:path";
import { officialValidatorReady } from "../validation/official.js";
import { SessionStore } from "../tenant/sessions.js";
import { RefusedError, TenantStore } from "../tenant/store.js";
import { AttemptLimiter } from "../access/limiter.js";
import type { AppContext } from "./context.js";
import type { Extension } from "./extension.js";
import { registerAccessRoutes } from "./routes/access.js";
import { registerArchiveRoutes } from "./routes/archive.js";
import { registerAuthRoutes } from "./routes/auth.js";
import { registerDocumentRoutes } from "./routes/documents.js";
import { registerCompanyRoutes } from "./routes/company.js";
import { registerInvoiceRoutes } from "./routes/invoices.js";
import { registerMasterRoutes } from "./routes/master.js";
import { registerReceiveRoutes } from "./routes/receive.js";
import { registerPublicCheckRoutes } from "./routes/public-check.js";

// Builds the server. Without an add-on this is the free edition.
export async function buildApp(store: TenantStore, sessions = new SessionStore(), extension?: Extension) {
  // Behind a proxy, set TRUST_PROXY=1 so the login limit sees the real caller address.
  const app = Fastify({ trustProxy: process.env.TRUST_PROXY === "1", bodyLimit: 12 * 1024 * 1024 });
  const hooks: AppContext["hooks"] = {};
  app.addHook("onRequest", async (request, reply) => {
    if (hooks.onRequest) await hooks.onRequest(request, reply);
    return reply.sent ? reply : undefined;
  });
  // Every route is noted as it is added, so the API description can be written from the real list.
  const routeList: { method: string; url: string }[] = [];
  app.addHook("onRoute", (route) => {
    for (const method of Array.isArray(route.method) ? route.method : [route.method]) {
      if (method !== "HEAD" && method !== "OPTIONS") routeList.push({ method, url: route.url });
    }
  });
  app.decorate("routeList", routeList);
  // Where to report a security problem (RFC 9116). Shown only when the operator has set a contact.
  app.get("/.well-known/security.txt", async (_request, reply) => {
    const contact = process.env.SECURITY_CONTACT;
    if (!contact) {
      reply.code(404);
      return { error: "Not found" };
    }
    const expires = new Date(Date.now() + 180 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
    reply.type("text/plain; charset=utf-8");
    return `Contact: ${/^(mailto:|https:)/.test(contact) ? contact : `mailto:${contact}`}\nExpires: ${expires}T00:00:00.000Z\nPreferred-Languages: de, en\n`;
  });
  await app.register(multipart, { limits: { fileSize: 15 * 1024 * 1024 } });
  await app.register(fastifyStatic, {
    root: path.join(process.cwd(), "public"),
    prefix: "/",
  });

  app.setErrorHandler((error, _request, reply) => {
    const message = error instanceof Error ? error.message : "Request failed.";
    if (error instanceof RefusedError) return reply.code(error.httpStatus).send({ error: message });
    const status = message.includes("not found") || message.includes("Sign in") ? 404 : 400;
    reply.code(message.startsWith("Too many") ? 429 : message.includes("Sign in") ? 401 : status).send({ error: message });
  });

  app.addHook("onSend", async (_request, reply) => {
    reply.header("x-robots-tag", "noindex, nofollow");
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    // Scripts run only from this server, so text that slips into a page cannot run as code.
    reply.header(
      "content-security-policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src 'self' blob:; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'",
    );
  });

  app.get("/health", async () => ({ ok: true, product: extension ? "cloud" : "community", officialValidator: officialValidatorReady() }));

  app.get("/legal/en16931", async () => ({
    notice: readFileSync(path.join(process.cwd(), "legal", "en16931-notice.txt"), "utf8").trim(),
  }));

  const ctx: AppContext = {
    store,
    sessions,
    limiter: new AttemptLimiter(),
    hooks,
    edition: { name: extension ? "enterprise" : "community", features: extension?.features ?? [] },
  };
  registerAuthRoutes(app, ctx);
  registerCompanyRoutes(app, ctx);
  registerMasterRoutes(app, ctx);
  registerInvoiceRoutes(app, ctx);
  registerDocumentRoutes(app, ctx);
  registerAccessRoutes(app, ctx);
  await registerReceiveRoutes(app, ctx);
  await registerPublicCheckRoutes(app, ctx);
  registerArchiveRoutes(app, ctx);
  await extension?.register(app, ctx);

  return app;
}

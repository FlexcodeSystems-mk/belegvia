import type { FastifyInstance } from "fastify";
import { checkBic, checkIban } from "../../engine/checks.js";
import { checkInvoice } from "../../engine/rules.js";
import type { Invoice } from "../../engine/invoice.js";
import { lookupVatId } from "../../engine/vat.js";
import { defaultSendingStatus } from "../../mail/sending.js";
import { featureModules } from "../../modules.js";
import type { CompanyProfile, ModuleFlags, Role } from "../../tenant/store.js";
import { sessionFrom, type AppContext } from "../context.js";

export function registerCompanyRoutes(app: FastifyInstance, ctx: AppContext) {
  // Which edition runs here and which paid features it has. The screens use it to hide what is not there.
  app.get("/edition", async () => ctx.edition);

  app.get("/modules", async (request) => {
    sessionFrom(ctx, request);
    return featureModules.filter((module) => module.edition === "core" || ctx.edition.name === "enterprise");
  });

  app.get("/company", async (request) => ctx.store.getCompany(sessionFrom(ctx, request)));

  app.post("/company/profile", async (request) => {
    return ctx.store.setCompanyProfile(sessionFrom(ctx, request), request.body as CompanyProfile);
  });

  app.get("/users", async (request) => ctx.store.listUsers(sessionFrom(ctx, request)));

  app.post("/users", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { email?: string; role?: Role; password?: string };
    if (!body?.email || !body.role || !body.password) throw new Error("Email, role and password are required.");
    if (!["owner", "creator", "approver", "viewer"].includes(body.role)) throw new Error("Unknown role.");
    ctx.store.addUser(session, body.email, body.role, body.password);
    return ctx.store.listUsers(session);
  });

  app.post("/company/bank", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { iban?: string; bic?: string };
    if (!body?.iban) throw new Error("IBAN is required.");
    const iban = checkIban(body.iban);
    if (!iban.ok) throw new Error(iban.reason);
    if (body.bic) {
      const bic = checkBic(body.bic);
      if (!bic.ok) throw new Error(bic.reason);
    }
    return ctx.store.setCompanyBank(session, iban.iban, body.bic);
  });

  app.get("/billing", async (request) => {
    const session = sessionFrom(ctx, request);
    const company = ctx.store.getCompany(session);
    void company;
    return ctx.store.usage(session);
  });

  app.get("/setup", async (request) => ctx.store.setupStatus(sessionFrom(ctx, request)));

  app.get("/company/modules", async (request) => ctx.store.moduleFlags(sessionFrom(ctx, request)));

  app.post("/company/modules", async (request) => {
    return ctx.store.setModuleFlags(sessionFrom(ctx, request), request.body as Partial<ModuleFlags>);
  });

  app.get("/usage", async (request) => ctx.store.usage(sessionFrom(ctx, request)));

  app.get("/audit", async (request) => ctx.store.listAudit(sessionFrom(ctx, request)));

  app.post("/company/logo", async (request) => {
    const logo = String((request.body as { logo?: string }).logo ?? "");
    return ctx.store.setLogo(sessionFrom(ctx, request), logo);
  });

  app.get("/mail/status", async (request) => {
    sessionFrom(ctx, request);
    return {
      sending: defaultSendingStatus(),
      receiving: {
        upload: true,
        emailPaste: true,
        mailbox: false,
        smtp: false,
        resend: false,
        imap: false,
        peppol: false,
        ...ctx.hooks.receivingStatus?.(),
      },
    };
  });

  app.post("/checks/iban", async (request) => {
    sessionFrom(ctx, request);
    return checkIban(String((request.body as { value?: string }).value ?? ""));
  });
  app.post("/checks/bic", async (request) => {
    sessionFrom(ctx, request);
    return checkBic(String((request.body as { value?: string }).value ?? ""));
  });
  app.post("/checks/vat", async (request) => {
    sessionFrom(ctx, request);
    return lookupVatId(String((request.body as { value?: string }).value ?? ""));
  });
  app.post("/checks/invoice", async (request) => {
    sessionFrom(ctx, request);
    return checkInvoice(request.body as Invoice);
  });
}

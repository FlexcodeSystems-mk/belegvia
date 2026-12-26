import type { FastifyInstance } from "fastify";
import type { Role } from "../../tenant/store.js";
import { sessionFrom, type AppContext } from "../context.js";

export function registerAccessRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/users/invite", async (request) => {
    const session = sessionFrom(ctx, request);
    const body = request.body as { email?: string; role?: Role };
    if (!body?.email || !body.role) throw new Error("Email and role are required.");
    return ctx.store.createInvite(session, body.email, body.role);
  });

  app.post("/users/:id/reset", async (request) => {
    const id = (request.params as { id: string }).id;
    const reset = ctx.store.issuePasswordReset(sessionFrom(ctx, request), id);
    // Whoever is signed in as that user is signed out, in case the account was taken over.
    ctx.sessions.revokeUser(id);
    return reset;
  });

  app.post("/security/totp/start", async (request) => ctx.store.beginTotp(sessionFrom(ctx, request)));

  app.post("/security/totp/confirm", async (request) => {
    const code = String((request.body as { code?: string }).code ?? "");
    return ctx.store.confirmTotp(sessionFrom(ctx, request), code);
  });

  app.get("/backup", async (request) => ctx.store.tenantBackup(sessionFrom(ctx, request)));

  app.post("/company/retention", async (request) => {
    const years = Number((request.body as { years?: number }).years ?? 10);
    return ctx.store.setRetention(sessionFrom(ctx, request), years);
  });

}

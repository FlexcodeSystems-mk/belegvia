import type { FastifyInstance } from "fastify";
import { BRAND } from "../../brand.js";
import { sendTextMail } from "../../mail/sending.js";
import { issueSession, publicOrigin, requireSession, sessionFrom, tokenFrom, type AppContext } from "../context.js";

// Mails the confirmation link. False when no link was due or the mail could not be sent.
async function sendConfirmation(ctx: AppContext, userId: string): Promise<boolean> {
  const link = ctx.store.requestEmailConfirmation(userId);
  if (!link) return false;
  try {
    const result = await sendTextMail({
      to: link.email,
      subject: `${BRAND.name}: bitte E-Mail-Adresse bestätigen`,
      text: `Guten Tag,\n\nbitte bestätigen Sie Ihre E-Mail-Adresse mit diesem Link. Er gilt zwei Tage.\n\n${publicOrigin()}/?confirm=${link.token}\n\nWenn Sie sich nicht angemeldet haben, ist nichts zu tun.`,
    });
    return result.sent;
  } catch {
    return false;
  }
}

export function registerAuthRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/signup-status", async () => ({ open: ctx.store.signupOpen() }));

  app.post("/tenants", async (request) => {
    const body = request.body as { name?: string; email?: string; password?: string };
    if (!body?.name || !body?.email || !body?.password) {
      throw new Error("Company name, email and password are required.");
    }
    const session = ctx.store.createTenant(body.name, body.email, body.password);
    const mailed = await sendConfirmation(ctx, session.userId);
    return { ...issueSession(ctx.sessions, session), emailPending: ctx.store.emailPending(session), confirmationMailed: mailed };
  });

  app.post("/email/confirm", async (request) => {
    const keys = [`confirm:${request.ip}`];
    ctx.limiter.assertAllowed(keys);
    try {
      return ctx.store.confirmEmail(String((request.body as { token?: string }).token ?? ""));
    } catch (error) {
      ctx.limiter.fail(keys);
      throw error;
    }
  });

  app.post("/email/confirm/resend", async (request) => {
    const session = sessionFrom(ctx, request);
    const keys = [`confirmsend:${session.userId}`];
    ctx.limiter.assertAllowed(keys);
    ctx.limiter.fail(keys);
    return { mailed: await sendConfirmation(ctx, session.userId) };
  });

  app.post("/login", async (request) => {
    const body = request.body as { email?: string; password?: string; totp?: string };
    if (!body?.email || !body?.password) throw new Error("Email and password are required.");
    // Wrong passwords are counted per account and per network address.
    const keys = [`login:${String(body.email).toLowerCase()}`, `ip:${request.ip}`];
    ctx.limiter.assertAllowed(keys);
    try {
      const session = ctx.store.login(body.email, body.password, body.totp);
      ctx.limiter.succeed([keys[0]!]);
      return issueSession(ctx.sessions, session);
    } catch (error) {
      if (!(error instanceof Error && error.message === "Second factor required.")) ctx.limiter.fail(keys);
      throw error;
    }
  });

  app.post("/password/reset-request", async (request) => {
    const email = String((request.body as { email?: string }).email ?? "");
    const keys = [`reset:${request.ip}`, `reset:${email.toLowerCase()}`];
    ctx.limiter.assertAllowed(keys);
    ctx.limiter.fail(keys);
    const reset = ctx.store.requestPasswordReset(email);
    // The answer is the same whether the address is known or not.
    if ("token" in reset && reset.token) {
      try {
        await sendTextMail({
          to: email.trim().toLowerCase(),
          subject: `${BRAND.name}: neues Passwort`,
          text: `Guten Tag,\n\nmit diesem Link setzen Sie ein neues Passwort. Er gilt eine Stunde.\n\n${publicOrigin()}/?reset=${reset.token}\n\nWenn Sie das nicht angefordert haben, ist nichts zu tun.`,
        });
      } catch {
        // A mail problem must not show whether the address exists.
      }
    }
    return { ok: true };
  });

  app.post("/password/reset", async (request) => {
    const body = request.body as { token?: string; password?: string };
    if (!body.token || !body.password) throw new Error("Reset token and password are required.");
    const keys = [`resetuse:${request.ip}`];
    ctx.limiter.assertAllowed(keys);
    try {
      return ctx.store.resetPassword(body.token, body.password);
    } catch (error) {
      ctx.limiter.fail(keys);
      throw error;
    }
  });

  app.post("/invites/accept", async (request) => {
    const body = request.body as { token?: string; password?: string };
    if (!body.token || !body.password) throw new Error("Invitation token and password are required.");
    const keys = [`invite:${request.ip}`];
    ctx.limiter.assertAllowed(keys);
    try {
      return issueSession(ctx.sessions, ctx.store.acceptInvite(body.token, body.password));
    } catch (error) {
      ctx.limiter.fail(keys);
      throw error;
    }
  });

  app.post("/logout", async (request) => {
    ctx.sessions.revoke(tokenFrom(request.headers.authorization));
    return { ok: true };
  });

  app.get("/session", async (request) => {
    const session = requireSession(ctx.sessions, request.headers.authorization);
    return { ...session, company: ctx.store.getCompany(session), setup: ctx.store.setupStatus(session), emailPending: ctx.store.emailPending(session) };
  });

  app.get("/sessions", async (request) => {
    const session = sessionFrom(ctx, request);
    const current = tokenFrom(request.headers.authorization);
    return ctx.sessions.listForUser(session.userId, current);
  });

  app.post("/sessions/revoke-others", async (request) => {
    const session = sessionFrom(ctx, request);
    return ctx.sessions.revokeOthers(session.userId, tokenFrom(request.headers.authorization));
  });
}

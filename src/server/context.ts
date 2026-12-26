import type { FastifyReply, FastifyRequest } from "fastify";
import type { AttemptLimiter } from "../access/limiter.js";
import { SessionStore } from "../tenant/sessions.js";
import type { Session, StoredInvoice, TenantStore } from "../tenant/store.js";

// Places where an add-on can plug in. The free edition leaves all of them empty.
export type AppHooks = {
  // Sees every request first. An answer sent here ends the request.
  onRequest?: (request: FastifyRequest, reply: FastifyReply) => unknown;
  // Turns a token that is not a sign-in (for example an API key) into a session.
  resolveToken?: (token: string) => Session | undefined;
  // Tells other systems that something happened.
  notify?: (session: Session, event: string, payload: unknown) => Promise<void>;
  // Runs after an outgoing invoice was saved, with the request body.
  invoiceSaved?: (session: Session, stored: StoredInvoice, body: unknown) => StoredInvoice;
  // Extra ways of receiving that are switched on.
  receivingStatus?: () => Record<string, boolean>;
};

export type Edition = { name: "community" | "enterprise"; features: string[] };

export type AppContext = {
  store: TenantStore;
  sessions: SessionStore;
  limiter: AttemptLimiter;
  hooks: AppHooks;
  edition: Edition;
};

// The address the app is reached at from outside, for links in mails and payment return pages.
export function publicOrigin(): string {
  const configured = process.env.PUBLIC_APP_URL?.replace(/\/$/, "");
  if (configured) {
    const parsed = new URL(configured);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") throw new Error("PUBLIC_APP_URL must use http or https.");
    return parsed.origin;
  }
  if (process.env.NODE_ENV === "production") throw new Error("PUBLIC_APP_URL is required.");
  return `http://127.0.0.1:${process.env.PORT ?? "3000"}`;
}

export function issueSession(sessions: SessionStore, session: Session) {
  return { token: sessions.issue(session), tenantId: session.tenantId, role: session.role };
}

export function requireSession(sessions: SessionStore, header: string | undefined): Session {
  const session = sessions.get(tokenFrom(header));
  if (!session) throw new Error("Sign in required.");
  return session;
}

export function sessionFrom(ctx: AppContext, request: FastifyRequest): Session {
  const token = tokenFrom(request.headers.authorization) ?? headerKey(request.headers["x-api-key"]);
  const session = ctx.sessions.get(token) ?? (token ? ctx.hooks.resolveToken?.(token) : undefined);
  if (!session) throw new Error("Sign in required.");
  return session;
}

function headerKey(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export function tokenFrom(header: string | undefined): string | undefined {
  return header?.replace(/^Bearer\s+/i, "");
}

export async function notify(ctx: AppContext, session: Session, event: string, payload: unknown) {
  await ctx.hooks.notify?.(session, event, payload);
}

import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { Session } from "./store.js";

type StoredSession = Session & { issuedAt?: string };

export class SessionStore {
  private readonly sessions = new Map<string, StoredSession>();

  constructor(private readonly file?: string) {
    if (file) this.load();
  }

  issue(session: Session): string {
    const token = randomUUID();
    this.sessions.set(hashSessionToken(token), { ...session, issuedAt: new Date().toISOString() });
    this.persist();
    return token;
  }

  get(token: string | undefined): Session | undefined {
    if (!token) return undefined;
    const key = hashSessionToken(token);
    const session = this.sessions.get(key);
    if (!session) return undefined;
    // A sign-in ends after a set number of days (SESSION_DAYS, 30 by default).
    const days = Number(process.env.SESSION_DAYS ?? 30);
    if (session.issuedAt && Date.now() - new Date(session.issuedAt).getTime() > days * 24 * 60 * 60 * 1000) {
      this.sessions.delete(key);
      this.persist();
      return undefined;
    }
    return session;
  }

  revokeUser(userId: string) {
    for (const [key, session] of this.sessions) if (session.userId === userId) this.sessions.delete(key);
    this.persist();
  }

  revoke(token: string | undefined) {
    if (!token) return;
    this.sessions.delete(hashSessionToken(token));
    this.persist();
  }

  listForUser(userId: string, currentToken?: string) {
    const current = currentToken ? hashSessionToken(currentToken) : undefined;
    return [...this.sessions.entries()]
      .filter(([, session]) => session.userId === userId)
      .map(([tokenHash, session]) => ({
        id: tokenHash.slice(0, 8),
        issuedAt: session.issuedAt ?? "",
        current: tokenHash === current,
      }));
  }

  revokeOthers(userId: string, keepToken: string | undefined) {
    const keep = keepToken ? hashSessionToken(keepToken) : undefined;
    for (const [tokenHash, session] of this.sessions) {
      if (session.userId === userId && tokenHash !== keep) this.sessions.delete(tokenHash);
    }
    this.persist();
    return { ok: true };
  }

  entries(): [string, Session][] {
    return [...this.sessions.entries()];
  }

  replace(entries: [string, Session][]) {
    this.sessions.clear();
    for (const [token, session] of entries) this.sessions.set(storedKey(token), session);
    this.persist();
  }

  private persist() {
    if (!this.file) return;
    mkdirSync(path.dirname(this.file), { recursive: true });
    writeFileSync(this.file, JSON.stringify(Object.fromEntries(this.sessions)));
  }

  private load() {
    if (!this.file) return;
    try {
      const saved = JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Session>;
      for (const [token, session] of Object.entries(saved)) this.sessions.set(storedKey(token), session);
    } catch {
      mkdirSync(path.dirname(this.file), { recursive: true });
    }
  }
}

function hashSessionToken(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

function storedKey(token: string) {
  return /^[a-f0-9]{64}$/.test(token) ? token : hashSessionToken(token);
}

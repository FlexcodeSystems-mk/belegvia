import { createHash } from "node:crypto";
import pg from "pg";
import type { SessionStore } from "./sessions.js";
import type { Session, TenantStore } from "./store.js";

export type PostgresHandle = {
  // How many saves ran and how many rows they wrote, for tests and monitoring.
  stats: { saves: number; rowsWritten: number; rowsDeleted: number };
  save: () => Promise<void>;
  close: () => Promise<void>;
};

export async function connectPostgres(
  store: TenantStore,
  sessions: SessionStore,
  url = process.env.DATABASE_URL,
): Promise<PostgresHandle | undefined> {
  if (!url) return undefined;
  const client = new pg.Client({ connectionString: url });
  try {
    await client.connect();
  } catch {
    return undefined;
  }

  await client.query(`
    create table if not exists app_state (
      id text primary key,
      body jsonb not null,
      updated_at timestamptz not null default now()
    )
  `);
  // Archived files are written once and never updated.
  await client.query(`
    create table if not exists archive_blobs (
      sha256 text primary key,
      content bytea not null,
      created_at timestamptz not null default now()
    )
  `);

  const known = new Set<string>();
  const blobs = await client.query<{ sha256: string; content: Buffer }>("select sha256, content from archive_blobs");
  for (const row of blobs.rows) {
    store.blobs.restore(row.sha256, row.content);
    known.add(row.sha256);
  }

  // One row per record. Only rows that changed are written on a save.
  await client.query(`
    create table if not exists records (
      kind text not null,
      id text not null,
      tenant_id text,
      body json not null,
      hash text not null,
      updated_at timestamptz not null default now(),
      primary key (kind, id)
    )
  `);
  await client.query("create index if not exists records_tenant on records (tenant_id, kind)");

  // What the database holds now: key -> hash.
  const written = new Map<string, string>();
  const rows = await client.query<{ kind: string; id: string; body: unknown; hash: string }>("select kind, id, body, hash from records");
  if (rows.rows.length) {
    const snapshot: Record<string, unknown[]> = {};
    const chains: Record<string, { at: number; entry: unknown }[]> = {};
    const sessionRows: [string, Session][] = [];
    for (const row of rows.rows) {
      written.set(`${row.kind}\u0000${row.id}`, row.hash);
      if (row.kind === "session") sessionRows.push([row.id, row.body as Session]);
      else if (row.kind === "chain") {
        const cut = row.id.lastIndexOf("#");
        (chains[row.id.slice(0, cut)] ??= []).push({ at: Number(row.id.slice(cut + 1)), entry: row.body });
      } else (snapshot[row.kind] ??= []).push(row.body);
    }
    store.importSnapshot({
      ...snapshot,
      tenants: snapshot.tenants ?? [],
      chains: Object.fromEntries(Object.entries(chains).map(([key, list]) => [key, list.sort((a, b) => a.at - b.at).map((item) => item.entry)])),
    });
    sessions.replace(sessionRows);
  } else {
    // First start after the change: take the data from the old single document. It stays in place as a backup.
    const saved = await client.query<{ body: { store?: unknown; sessions?: [string, unknown][] } }>(
      "select body from app_state where id = $1",
      ["main"],
    );
    const body = saved.rows[0]?.body;
    if (body?.store) store.importSnapshot(body.store);
    if (body?.sessions) sessions.replace(body.sessions as [string, Session][]);
  }

  let failed: unknown;
  let savedAt: string | undefined;
  store.storageStatus = () => ({ kind: "postgresql", savedAt, error: failed ? (failed instanceof Error ? failed.message : "The last save failed.") : undefined });
  const putBlob = async (sha: string, content: Buffer) => {
    if (known.has(sha)) return;
    known.add(sha);
    try {
      await client.query("insert into archive_blobs (sha256, content) values ($1, $2) on conflict (sha256) do nothing", [sha, content]);
    } catch (error) {
      known.delete(sha);
      failed = error;
      console.error("Archive file was not written to the database:", error);
    }
  };
  for (const sha of store.blobs.keys()) {
    const content = store.blobs.get(sha);
    if (content) await putBlob(sha, content);
  }
  store.blobs.onPut = (sha, content) => {
    void putBlob(sha, content);
  };
  store.blobs.onRemove = (sha) => {
    known.delete(sha);
    client.query("delete from archive_blobs where sha256 = $1", [sha]).catch((error: unknown) => {
      failed = error;
      console.error("Archive file was not removed from the database:", error);
    });
  };

  // Every record of the current state with its key, tenant and text.
  const currentRecords = () => {
    const list: { kind: string; id: string; tenantId: string | null; text: string }[] = [];
    const snapshot = store.exportSnapshot() as unknown as Record<string, unknown>;
    for (const [kind, value] of Object.entries(snapshot)) {
      if (kind === "chains" || kind === "archiveFiles" || !Array.isArray(value)) continue;
      for (const item of value as Record<string, unknown>[]) {
        const text = JSON.stringify(item);
        // Every record has an id or a token hash. Should one have neither, its content names it, so nothing is dropped.
        const id = String(item.id ?? item.tokenHash ?? createHash("sha1").update(text).digest("hex"));
        list.push({ kind, id, tenantId: kind === "tenants" ? id : ((item.tenantId as string | undefined) ?? null), text });
      }
    }
    // The archive log only grows, so each entry is its own row and old entries are never rewritten.
    for (const [tenantId, entries] of Object.entries((snapshot.chains ?? {}) as Record<string, unknown[]>)) {
      entries.forEach((entry, at) => list.push({ kind: "chain", id: `${tenantId}#${at}`, tenantId, text: JSON.stringify(entry) }));
    }
    for (const [token, session] of sessions.entries()) {
      list.push({ kind: "session", id: token, tenantId: (session as Session).tenantId ?? null, text: JSON.stringify(session) });
    }
    return list;
  };

  const stats = { saves: 0, rowsWritten: 0, rowsDeleted: 0 };
  const write = async () => {
    const records = currentRecords();
    const seen = new Set<string>();
    const changed: (typeof records[number] & { key: string; hash: string })[] = [];
    for (const record of records) {
      const key = `${record.kind}\u0000${record.id}`;
      seen.add(key);
      const hash = createHash("sha1").update(record.text).digest("hex");
      if (written.get(key) !== hash) changed.push({ ...record, key, hash });
    }
    const gone = [...written.keys()].filter((key) => !seen.has(key));
    stats.saves += 1;
    if (!changed.length && !gone.length) return;
    await client.query("begin");
    try {
      for (let at = 0; at < changed.length; at += 500) {
        const part = changed.slice(at, at + 500);
        await client.query(
          `insert into records (kind, id, tenant_id, body, hash, updated_at)
           select * from unnest($1::text[], $2::text[], $3::text[], $4::json[], $5::text[], $6::timestamptz[])
           on conflict (kind, id) do update set tenant_id = excluded.tenant_id, body = excluded.body, hash = excluded.hash, updated_at = excluded.updated_at`,
          [part.map((r) => r.kind), part.map((r) => r.id), part.map((r) => r.tenantId), part.map((r) => r.text), part.map((r) => r.hash), part.map(() => new Date().toISOString())],
        );
      }
      for (let at = 0; at < gone.length; at += 500) {
        const part = gone.slice(at, at + 500).map((key) => key.split("\u0000"));
        await client.query("delete from records where (kind, id) in (select * from unnest($1::text[], $2::text[]))", [part.map((k) => k[0]), part.map((k) => k[1])]);
      }
      await client.query("commit");
    } catch (error) {
      await client.query("rollback");
      throw error;
    }
    for (const record of changed) written.set(record.key, record.hash);
    for (const key of gone) written.delete(key);
    stats.rowsWritten += changed.length;
    stats.rowsDeleted += gone.length;
  };

  // Saves run one after another. Changes that arrive during a save are written by one more save,
  // so an older state can never land after a newer one.
  let wanted = false;
  let running: Promise<void> | undefined;
  const save = (): Promise<void> => {
    wanted = true;
    running ??= (async () => {
      try {
        while (wanted) {
          wanted = false;
          try {
            await write();
            failed = undefined;
            savedAt = new Date().toISOString();
          } catch (error) {
            failed = error;
            console.error("State was not written to the database:", error);
          }
        }
      } finally {
        running = undefined;
      }
    })();
    return running;
  };
  store.onPersist = () => {
    void save();
  };
  await save();
  if (failed) throw failed instanceof Error ? failed : new Error("The database did not accept the first save.");

  return {
    stats,
    save,
    close: async () => {
      await save();
      await client.end();
    },
  };
}

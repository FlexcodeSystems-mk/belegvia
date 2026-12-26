import { createHash } from "node:crypto";

export type ArchiveEntry = {
  seq: number;
  tenantId: string;
  invoiceId: string;
  action: string;
  fileSha256: string;
  prevHash: string;
  hash: string;
  at: string;
  userId?: string;
};

export function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

export function appendArchiveEntry(
  chain: ArchiveEntry[],
  input: { tenantId: string; invoiceId: string; action: string; file: string | Buffer; at?: string; userId?: string },
): ArchiveEntry {
  const prevHash = chain.at(-1)?.hash ?? "0".repeat(64);
  const fileSha256 = sha256(input.file);
  const at = input.at ?? new Date().toISOString();
  const seq = chain.length + 1;
  const hash = sha256(archivePayload({ seq, tenantId: input.tenantId, invoiceId: input.invoiceId, action: input.action, fileSha256, prevHash, at, userId: input.userId }));
  const entry: ArchiveEntry = {
    seq,
    tenantId: input.tenantId,
    invoiceId: input.invoiceId,
    action: input.action,
    fileSha256,
    prevHash,
    hash,
    at,
    userId: input.userId,
  };
  chain.push(entry);
  return entry;
}

export function verifyArchive(chain: ArchiveEntry[], files: Map<number, string | Buffer>): { ok: boolean; reason?: string } {
  let prevHash = "0".repeat(64);
  for (const [index, entry] of chain.entries()) {
    if (entry.seq !== index + 1) return { ok: false, reason: "Archive sequence is broken." };
    if (entry.prevHash !== prevHash) return { ok: false, reason: "Archive hash chain is broken." };
    const file = files.get(entry.seq);
    if (file == null) return { ok: false, reason: `Archived file ${entry.seq} is missing.` };
    if (sha256(file) !== entry.fileSha256) {
      return { ok: false, reason: `Archived file ${entry.seq} was changed.` };
    }
    const expected = sha256(archivePayload(entry));
    if (expected !== entry.hash) return { ok: false, reason: "Archive entry hash does not match." };
    prevHash = entry.hash;
  }
  return { ok: true };
}

function archivePayload(entry: {
  seq: number;
  tenantId: string;
  invoiceId: string;
  action: string;
  fileSha256: string;
  prevHash: string;
  at: string;
  userId?: string;
}): string {
  const base = `${entry.seq}|${entry.tenantId}|${entry.invoiceId}|${entry.action}|${entry.fileSha256}|${entry.prevHash}|${entry.at}`;
  return entry.userId ? `${base}|${entry.userId}` : base;
}

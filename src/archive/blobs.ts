import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";

// Archived files are stored once, under the SHA-256 of their content.
// They are written once and never changed, so saving the app state no longer rewrites them.
export class BlobStore {
  private readonly memory = new Map<string, Buffer>();
  onPut?: (sha: string, content: Buffer) => void;
  onRemove?: (sha: string) => void;

  constructor(private readonly dir?: string) {
    if (dir) mkdirSync(dir, { recursive: true });
  }

  put(content: string | Buffer): string {
    const buffer = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const sha = createHash("sha256").update(buffer).digest("hex");
    if (this.has(sha)) return sha;
    this.write(sha, buffer);
    this.onPut?.(sha, buffer);
    return sha;
  }

  // Puts back a file that another store (the database) already holds.
  restore(sha: string, content: Buffer) {
    if (!/^[a-f0-9]{64}$/.test(sha) || this.has(sha)) return;
    if (createHash("sha256").update(content).digest("hex") !== sha) return;
    this.write(sha, content);
  }

  has(sha: string): boolean {
    if (!/^[a-f0-9]{64}$/.test(sha)) return false;
    return this.dir ? existsSync(path.join(this.dir, sha)) : this.memory.has(sha);
  }

  get(sha: string): Buffer | undefined {
    if (!/^[a-f0-9]{64}$/.test(sha)) return undefined;
    if (!this.dir) return this.memory.get(sha);
    try {
      return readFileSync(path.join(this.dir, sha));
    } catch {
      return undefined;
    }
  }

  // Takes a file out for good. The caller has made sure that no record names it any more.
  remove(sha: string): boolean {
    if (!this.has(sha)) return false;
    if (this.dir) rmSync(path.join(this.dir, sha), { force: true });
    else this.memory.delete(sha);
    this.onRemove?.(sha);
    return true;
  }

  keys(): string[] {
    if (!this.dir) return [...this.memory.keys()];
    return readdirSync(this.dir).filter((name) => /^[a-f0-9]{64}$/.test(name));
  }

  // How many files there are and the space they take.
  usage(): { files: number; bytes: number } {
    let bytes = 0;
    const names = this.keys();
    for (const name of names) bytes += this.dir ? (statSync(path.join(this.dir, name), { throwIfNoEntry: false })?.size ?? 0) : (this.memory.get(name)?.length ?? 0);
    return { files: names.length, bytes };
  }

  private write(sha: string, buffer: Buffer) {
    if (!this.dir) {
      this.memory.set(sha, buffer);
      return;
    }
    const target = path.join(this.dir, sha);
    const temp = `${target}.${process.pid}.tmp`;
    writeFileSync(temp, buffer);
    renameSync(temp, target);
  }
}

export function looksBinary(buffer: Buffer): boolean {
  return buffer.subarray(0, 5).toString("latin1") === "%PDF-" || buffer.subarray(0, 4096).includes(0);
}

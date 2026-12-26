import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Finding } from "../engine/rules.js";

// A second, independent checker (Mustang, which also runs veraPDF for the PDF part). It is a separate program
// that is not shipped with this project. When its jar is present, a second opinion can be asked for per invoice.
export type SecondOpinion = {
  tool: string;
  version?: string;
  valid: boolean;
  checkedAt: string;
  rulesFired?: number;
  findings: Finding[];
};

export function secondValidatorJar(): string | undefined {
  const fromEnv = process.env.SECOND_VALIDATOR_JAR;
  if (fromEnv) return existsSync(fromEnv) ? fromEnv : undefined;
  const dir = path.join(process.cwd(), ".pipeline");
  if (!existsSync(dir)) return undefined;
  const jar = readdirSync(dir).filter((name) => /^Mustang-CLI-.*\.jar$/.test(name)).sort().pop();
  return jar ? path.join(dir, jar) : undefined;
}

export function secondValidatorReady(): boolean {
  return Boolean(secondValidatorJar());
}

let running = 0;

export async function secondOpinion(content: Buffer | string, kind: "xml" | "pdf"): Promise<SecondOpinion> {
  const jar = secondValidatorJar();
  if (!jar) throw new Error("The second validator is not installed.");
  // Each run starts a Java program. More than two at once would starve the server.
  if (running >= 2) throw new Error("The second validator is busy. Please try again in a moment.");
  running += 1;
  const dir = mkdtempSync(path.join(os.tmpdir(), "kb-second-"));
  const file = path.join(dir, kind === "pdf" ? "invoice.pdf" : "invoice.xml");
  try {
    writeFileSync(file, content);
    const report = await run(["-jar", jar, "--action", "validate", "--source", file, "--no-notices"]);
    return readSecondReport(report);
  } finally {
    running -= 1;
    rmSync(dir, { recursive: true, force: true });
  }
}

function run(args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("java", args, { stdio: ["ignore", "pipe", "ignore"] });
    let out = "";
    const timer = setTimeout(() => {
      child.kill();
      reject(new Error("The second validator took too long."));
    }, 60000);
    child.stdout.on("data", (chunk: Buffer) => {
      if (out.length < 2_000_000) out += chunk.toString("utf8");
    });
    child.on("error", () => {
      clearTimeout(timer);
      reject(new Error("The second validator could not be started."));
    });
    child.on("close", () => {
      clearTimeout(timer);
      resolve(out);
    });
  });
}

export function readSecondReport(report: string): SecondOpinion {
  const checkedAt = new Date().toISOString();
  if (!report.includes("<validation")) throw new Error("The second validator wrote no report.");
  const statuses = [...report.matchAll(/<summary status="([^"]+)"/g)].map((match) => match[1]);
  const findings: Finding[] = [];
  const seen = new Set<string>();
  for (const match of report.matchAll(/<(error|warning)\b[^>]*>([\s\S]*?)<\/\1>/g)) {
    const text = decode(match[2] ?? "").replace(/\s+/g, " ").trim();
    const id = text.match(/\[ID ([A-Z0-9-]+)\]/)?.[1] ?? text.match(/^\[([A-Z0-9-]+)\]/)?.[1] ?? "SECOND";
    const plain = text.replace(/\s*\(\[ID [^)]*\)\s*$/, "").replace(/^\[[A-Z0-9-]+\]-?\s*/, "");
    const key = `${id}|${plain}`;
    if (seen.has(key) || !plain) continue;
    seen.add(key);
    findings.push({ id, severity: match[1] === "warning" ? "warning" : "error", de: `Zweitprüfung: ${plain}`, en: `Second check: ${plain}` });
  }
  if (/<exception\b|not well-formed|XML could not be parsed/i.test(report) && !findings.length) {
    findings.push({ id: "SECOND-XML", severity: "error", de: "Zweitprüfung: Die Datei ließ sich nicht lesen.", en: "Second check: the file could not be read." });
  }
  const valid = statuses.length > 0 && statuses[statuses.length - 1] === "valid";
  return {
    tool: "Mustang",
    version: report.match(/<validator version="([^"]+)"/)?.[1],
    valid,
    checkedAt,
    rulesFired: Number(report.match(/<fired>(\d+)<\/fired>/)?.[1] ?? 0) || undefined,
    findings: findings.slice(0, 60),
  };
}

function decode(value: string): string {
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

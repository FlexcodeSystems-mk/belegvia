import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { effectiveSettings } from "../settings.js";
import { officialValidatorReady } from "../validation/official.js";

// What is checked before the server goes live. A blocker means: do not open it to users yet.
export type PreflightItem = { level: "ok" | "warning" | "blocker"; id: string; text: string };

type Env = Record<string, string | undefined>;

export function corePreflight(env: Env = effectiveSettings(), root = process.cwd()): PreflightItem[] {
  const items: PreflightItem[] = [];
  const add = (level: PreflightItem["level"], id: string, text: string) => items.push({ level, id, text });
  const production = env.NODE_ENV === "production";

  const major = Number(process.versions.node.split(".")[0]);
  add(major >= 22 ? "ok" : "blocker", "node", major >= 22 ? `Node ${process.versions.node}` : `Node 22 or newer is needed, this is ${process.versions.node}.`);

  const java = spawnSync("java", ["-version"], { encoding: "utf8" });
  add(java.status === 0 ? "ok" : "blocker", "java", java.status === 0 ? "Java is installed (the official validator needs it)." : "Java was not found. Install Java 21: the official validator needs it.");
  add(officialValidatorReady() ? "ok" : "blocker", "validator", officialValidatorReady() ? "The official validator is installed." : "The official validator is not installed. Run: npm run install-validator");

  if (env.DATABASE_URL) add("ok", "storage", "Data goes to PostgreSQL (DATABASE_URL is set). Whether it answers shows at start.");
  else {
    const dataDir = path.join(root, "data");
    try {
      // The folder is made at the first save. Here only: could it be written?
      accessSync(existsSync(dataDir) ? dataDir : root, constants.W_OK);
      add(production ? "warning" : "ok", "storage", production ? "Data goes to files in ./data. Put that folder on a disk that is backed up, or set DATABASE_URL." : "Data goes to files in ./data.");
    } catch {
      add("blocker", "storage", "The folder ./data cannot be written, and DATABASE_URL is not set.");
    }
  }

  if (!env.PUBLIC_APP_URL) add(production ? "blocker" : "warning", "address", "PUBLIC_APP_URL is not set. Links in mails need the address users reach the app at.");
  else if (production && !env.PUBLIC_APP_URL.startsWith("https://")) add("blocker", "address", "PUBLIC_APP_URL must start with https:// on a live server.");
  else add("ok", "address", `Public address: ${env.PUBLIC_APP_URL}`);

  const mail = env.RESEND_API_KEY ? Boolean(env.RESEND_FROM || env.SMTP_FROM) : Boolean(env.SMTP_HOST);
  add(mail ? "ok" : "warning", "mail", mail ? "Mail sending is set up." : "Mail sending is not set up (SMTP_HOST, or RESEND_API_KEY with RESEND_FROM). Invoices can only be downloaded, and no password or confirmation mail goes out.");

  if (env.REQUIRE_EMAIL_CONFIRMATION === "1" && !mail) add("warning", "confirmation", "REQUIRE_EMAIL_CONFIRMATION=1 has no effect until mail sending is set up. New addresses are not checked.");
  else if (env.REQUIRE_EMAIL_CONFIRMATION === "1") add("ok", "confirmation", "New accounts must confirm their email address.");

  add(env.TRUST_PROXY === "1" ? "ok" : "warning", "proxy", env.TRUST_PROXY === "1" ? "TRUST_PROXY=1: the login limit sees the real caller behind the proxy." : "TRUST_PROXY is not set. Behind a reverse proxy set TRUST_PROXY=1, or the login limit counts the proxy as one caller.");
  add(env.SECURITY_CONTACT ? "ok" : "warning", "security-contact", env.SECURITY_CONTACT ? "A security contact is published at /.well-known/security.txt." : "SECURITY_CONTACT is not set, so /.well-known/security.txt is not published.");

  // Texts that must be replaced before the project is published.
  const marks: [string, string][] = [["LICENSE", "COPYRIGHT HOLDER"], ["README.md", "COPYRIGHT HOLDER"], ["SECURITY.md", "SECURITY CONTACT"]];
  for (const [file, mark] of marks) {
    const full = path.join(root, file);
    if (existsSync(full) && readFileSync(full, "utf8").includes(mark)) add("warning", `placeholder-${file}`, `${file} still says "${mark}". Replace it before publishing.`);
  }
  // Checking extras: both are optional and off unless set up.
  if (env.PUBLIC_CHECKER === "1") items.push({ level: "ok", id: "public-check", text: `The public check page (/check.html) is on, limited to ${env.PUBLIC_CHECK_PER_HOUR ?? 20} checks per address and hour.` });
  else items.push({ level: "warning", id: "public-check", text: "The public check page is off (PUBLIC_CHECKER=1 switches it on). Visitors cannot check a file without an account." });
  if (env.SECOND_VALIDATOR_JAR && !existsSync(env.SECOND_VALIDATOR_JAR)) items.push({ level: "blocker", id: "second-validator", text: "SECOND_VALIDATOR_JAR points to a file that does not exist." });
  else if (!env.SECOND_VALIDATOR_JAR && !existsSync(path.join(root, ".pipeline")) ) items.push({ level: "warning", id: "second-validator", text: "No second validator is installed (npm run format-check downloads Mustang, or set SECOND_VALIDATOR_JAR). The second opinion button stays hidden." });
  return items;
}

export function printPreflight(items: PreflightItem[], log: (line: string) => void = console.log): { blockers: number; warnings: number } {
  const sign = { ok: "ok      ", warning: "WARNING ", blocker: "BLOCKER " };
  for (const item of items) log(`${sign[item.level]} ${item.text}`);
  return { blockers: items.filter((item) => item.level === "blocker").length, warnings: items.filter((item) => item.level === "warning").length };
}

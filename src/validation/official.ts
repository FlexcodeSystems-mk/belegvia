import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import type { Finding } from "../engine/rules.js";

export type OfficialValidation = {
  accepted: boolean;
  checkedAt: string;
  scenario?: string;
  findings: Finding[];
};

const root = process.cwd();
let daemon: ChildProcess | undefined;
let daemonPort = 0;
let starting: Promise<number> | undefined;

export type ValidatorVersions = { validator: string; rules: string; rulesRelease: string };

export function validatorVersions(): ValidatorVersions {
  try {
    return JSON.parse(readFileSync(path.join(root, "validator-versions.json"), "utf8")) as ValidatorVersions;
  } catch {
    return { validator: "1.6.3", rules: "XRechnung 3.0.2", rulesRelease: "2026-08-31" };
  }
}

// Asks the publisher (KoSIT on GitHub) for the newest rule release. Returns nothing when it cannot be reached.
export async function latestRulesRelease(): Promise<string | undefined> {
  try {
    const response = await fetch("https://api.github.com/repos/itplr-kosit/validator-configuration-xrechnung/releases/latest", {
      headers: { accept: "application/vnd.github+json", "user-agent": "belegvia" },
      signal: AbortSignal.timeout(6000),
    });
    if (!response.ok) return undefined;
    const tag = String(((await response.json()) as { tag_name?: string }).tag_name ?? "");
    return /^v?\d{4}-\d{2}-\d{2}$/.test(tag) ? tag.replace(/^v/, "") : undefined;
  } catch {
    return undefined;
  }
}

export function officialValidatorPaths() {
  const cache = process.env.OFFICIAL_VALIDATOR_DIR || path.join(root, ".pipeline");
  const jar = path.join(cache, `validator-${validatorVersions().validator}-standalone.jar`);
  const scenarios = findFile(path.join(cache, "config"), "scenarios.xml");
  return { cache, jar, scenarios, repository: scenarios ? path.dirname(scenarios) : undefined };
}

export function officialValidatorReady(): boolean {
  const paths = officialValidatorPaths();
  return existsSync(paths.jar) && Boolean(paths.scenarios);
}

export async function validateOfficialXml(xml: string): Promise<OfficialValidation> {
  const checkedAt = new Date().toISOString();
  if (!xml.includes("<")) {
    return failure(checkedAt, "OFFICIAL-XML", "Die amtliche Prüfung braucht eine Rechnungs-XML.", "Official validation needs invoice XML.");
  }
  if (!officialValidatorReady()) {
    return failure(checkedAt, "OFFICIAL-MISSING", "Der amtliche Prüfer ist nicht installiert.", "The official validator is not installed.");
  }
  // MINIMUM and BASIC WL carry no invoice lines. They are not an e-invoice under German VAT law.
  if (/urn:factur-x\.eu:1p0:(minimum|basicwl)\s*</.test(xml)) {
    return failure(
      checkedAt,
      "DE-PROFILE",
      "Die Profile MINIMUM und BASIC WL sind keine E-Rechnung nach § 14 UStG. Bitte EN 16931 oder XRechnung wählen.",
      "The profiles MINIMUM and BASIC WL are not an e-invoice under section 14 of the German VAT Act. Choose EN 16931 or XRechnung.",
    );
  }
  // BASIC and EXTENDED have no own test scenario. Their content is checked against the EN 16931 rules.
  const checked = xml.replace(
    /(<(?:\w+:)?ID>)\s*urn:cen\.eu:en16931:2017#(?:compliant|conformant)#urn:factur-x\.eu:1p0:(?:basic|extended)\s*(<\/)/,
    "$1urn:cen.eu:en16931:2017$2",
  );
  try {
    const port = await ensureDaemon();
    const response = await fetch(`http://127.0.0.1:${port}/invoice.xml`, {
      method: "POST",
      headers: { "content-type": "application/xml" },
      body: checked,
      signal: AbortSignal.timeout(20000),
    });
    const report = await response.text();
    if (!report.includes("<rep:report")) {
      return failure(checkedAt, "OFFICIAL-REPORT", "Der amtliche Prüfer hat keinen Bericht erzeugt.", "The official validator did not write a report.");
    }
    return readReport(report, checkedAt, response.status === 200);
  } catch {
    return failure(checkedAt, "OFFICIAL-RUN", "Die amtliche Prüfung konnte nicht gestartet werden.", "The official validator could not be started.");
  }
}

process.on("exit", () => {
  daemon?.kill();
});

export async function stopOfficialValidator() {
  starting = undefined;
  daemonPort = 0;
  if (!daemon) return;
  daemon.kill();
  daemon = undefined;
}

async function ensureDaemon(): Promise<number> {
  if (daemon && daemonPort) return daemonPort;
  if (!starting) starting = startDaemon();
  return starting;
}

async function startDaemon(): Promise<number> {
  const paths = officialValidatorPaths();
  if (!paths.scenarios || !paths.repository) throw new Error("The official validator is not installed.");
  const port = Number(process.env.OFFICIAL_VALIDATOR_PORT || (await freePort()));
  const child = spawn(
    "java",
    ["-jar", paths.jar, "-s", paths.scenarios, "-r", paths.repository, "-D", "-G", "-H", "127.0.0.1", "-P", String(port)],
    { stdio: "ignore" },
  );
  child.unref();
  daemon = child;
  child.on("exit", () => {
    if (daemon === child) {
      daemon = undefined;
      daemonPort = 0;
      starting = undefined;
    }
  });
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/invoice.xml`, {
        method: "POST",
        headers: { "content-type": "application/xml" },
        body: "<ping/>",
        signal: AbortSignal.timeout(2000),
      });
      if (response.status > 0) {
        daemonPort = port;
        return port;
      }
    } catch {
      await delay(200);
    }
  }
  child.kill();
  throw new Error("The official validator could not be started.");
}

function readReport(report: string, checkedAt: string, httpAccepted: boolean): OfficialValidation {
  const accepted = httpAccepted && /<rep:report\b[^>]*\bvalid="true"/.test(report) && report.includes("<rep:accept");
  const scenario = report.match(/<s:name>([^<]+)<\/s:name>/)?.[1];
  const findings: Finding[] = [];
  const messagePattern = /<rep:message\b([^>]*)>([\s\S]*?)<\/rep:message>/g;
  let match: RegExpExecArray | null;
  while ((match = messagePattern.exec(report))) {
    const attrs = match[1] ?? "";
    const level = attrs.match(/\blevel="([^"]+)"/)?.[1] ?? "error";
    const code = attrs.match(/\bcode="([^"]+)"/)?.[1] ?? "OFFICIAL";
    const text = decode(match[2] ?? "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    findings.push({
      id: code,
      severity: level === "warning" || level === "information" ? "warning" : "error",
      de: `Amtliche Prüfung: ${text}`,
      en: `Official check: ${text}`,
    });
  }
  if (!accepted && !findings.some((finding) => finding.severity === "error")) {
    findings.push({
      id: "OFFICIAL-REJECT",
      severity: "error",
      de: "Die amtliche Prüfung hat die Rechnung abgelehnt.",
      en: "The official validator rejected the invoice.",
    });
  }
  return { accepted, checkedAt, scenario, findings };
}

function failure(checkedAt: string, id: string, de: string, en: string): OfficialValidation {
  return { accepted: false, checkedAt, findings: [{ id, severity: "error", de, en }] };
}

function findFile(dir: string, name: string): string | undefined {
  if (!existsSync(dir)) return undefined;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    } else if (entry.name === name) {
      return full;
    }
  }
  return undefined;
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      const port = typeof address === "object" && address ? address.port : 0;
      server.close(() => (port ? resolve(port) : reject(new Error("No free port."))));
    });
    server.on("error", reject);
  });
}

function delay(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decode(value: string): string {
  return value
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&apos;", "'")
    .replaceAll("&amp;", "&");
}

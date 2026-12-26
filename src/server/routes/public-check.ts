import type { FastifyInstance } from "fastify";
import { assess } from "../../engine/assessment.js";
import { invoiceTotals } from "../../engine/invoice.js";
import { checkInvoice } from "../../engine/rules.js";
import { readInvoiceXml } from "../../engine/xml.js";
import { extractXmlFromPdf } from "../../pdf/invoice-pdf.js";
import { comparePdfWithInvoice } from "../../receive/compare.js";
import { officialValidatorReady, validateOfficialXml, validatorVersions } from "../../validation/official.js";
import type { AppContext } from "../context.js";

const MAX_BYTES = 5 * 1024 * 1024;
const PER_HOUR = Number(process.env.PUBLIC_CHECK_PER_HOUR ?? 20);
const hits = new Map<string, { count: number; first: number }>();
let active = 0;

export function publicCheckEnabled(): boolean {
  return process.env.PUBLIC_CHECKER === "1";
}

function allow(ip: string, now = Date.now()) {
  const entry = hits.get(ip);
  if (!entry || now - entry.first > 3600_000) {
    hits.set(ip, { count: 1, first: now });
    if (hits.size > 20000) for (const [key, value] of hits) if (now - value.first > 3600_000) hits.delete(key);
    return;
  }
  entry.count += 1;
  if (entry.count > PER_HOUR) throw new Error("Too many checks from this address. Please try again in an hour.");
}

// A check for anyone, without an account. The file is read, checked and forgotten: nothing is stored.
export async function registerPublicCheckRoutes(app: FastifyInstance, _ctx: AppContext) {
  app.get("/public/check/status", async () => ({ enabled: publicCheckEnabled(), validator: officialValidatorReady(), versions: validatorVersions(), maxBytes: MAX_BYTES }));

  app.post("/public/check", async (request) => {
    if (!publicCheckEnabled()) throw new Error("The public check is switched off on this server.");
    allow(request.ip);
    if (active >= 4) throw new Error("Many checks are running right now. Please try again in a moment.");
    const file = await request.file();
    if (!file) throw new Error("A file is required.");
    const buffer = await file.toBuffer();
    if (buffer.length > MAX_BYTES) throw new Error("The file is larger than 5 MB.");
    active += 1;
    try {
      const isPdf = buffer.subarray(0, 5).toString("latin1") === "%PDF-";
      const xml = isPdf ? extractXmlFromPdf(buffer) : buffer.toString("utf8");
      const versions = validatorVersions();
      const base = { checkedAt: new Date().toISOString(), versions, kind: isPdf ? "pdf" : "xml" };
      if (!xml || !xml.includes("<")) {
        const result = assess([{ source: "own", findings: [{ id: "FORMAT-NO-XML", severity: "error", de: isPdf ? "Das PDF enthält keinen Rechnungsdatensatz. Es ist ein einfaches PDF und keine E-Rechnung." : "Die Datei enthält kein XML.", en: isPdf ? "The PDF carries no invoice data. It is a plain PDF and not an e-invoice." : "The file contains no XML." }] }]);
        return { ...base, ...result };
      }
      let parsed: ReturnType<typeof readInvoiceXml> | undefined;
      try {
        parsed = readInvoiceXml(xml);
      } catch {
        parsed = undefined;
      }
      const official = await validateOfficialXml(xml);
      const own = parsed ? checkInvoice(parsed.invoice).filter((finding) => !/^(DUP|PAY-IBAN-CHANGE)/.test(finding.id)) : [{ id: "FORMAT-UNKNOWN", severity: "error" as const, de: "Die Datei ist weder XRechnung noch ZUGFeRD (UBL oder CII).", en: "The file is neither XRechnung nor ZUGFeRD (UBL or CII)." }];
      const compare = isPdf && parsed ? await comparePdfWithInvoice(buffer, parsed.invoice) : undefined;
      const result = assess([
        { source: "official", findings: official.findings },
        { source: "own", findings: own.filter((finding) => !official.findings.some((other) => other.id === finding.id)) },
        { source: "compare", findings: compare?.findings ?? [] },
      ]);
      const invoice = parsed?.invoice;
      return {
        ...base,
        ...result,
        format: parsed?.format,
        scenario: official.scenario,
        compare: compare ? { readable: compare.readable, checked: compare.checked } : undefined,
        // Only what a person needs to recognise the invoice. No lines, no bank details.
        summary: invoice ? { number: invoice.number, issueDate: invoice.issueDate, seller: invoice.seller?.name, buyer: invoice.buyer?.name, gross: invoiceTotals(invoice).gross, currency: invoice.currency } : undefined,
      };
    } finally {
      active -= 1;
    }
  });
}

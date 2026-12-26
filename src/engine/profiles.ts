import type { InvoiceProfile } from "./invoice.js";

export const XRECHNUNG_VERSION = process.env.XRECHNUNG_VERSION === "4.0" ? "4.0" : "3.0";

export const GUIDELINES: Record<InvoiceProfile, string> = {
  minimum: "urn:factur-x.eu:1p0:minimum",
  basicwl: "urn:factur-x.eu:1p0:basicwl",
  basic: "urn:cen.eu:en16931:2017#compliant#urn:factur-x.eu:1p0:basic",
  en16931: "urn:cen.eu:en16931:2017",
  extended: "urn:cen.eu:en16931:2017#conformant#urn:factur-x.eu:1p0:extended",
  xrechnung:
    XRECHNUNG_VERSION === "4.0"
      ? "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_4.0"
      : "urn:cen.eu:en16931:2017#compliant#urn:xeinkauf.de:kosit:xrechnung_3.0",
};

export function profileFromGuideline(guideline: string): InvoiceProfile {
  const value = guideline.trim();
  if (value.includes("xrechnung")) return "xrechnung";
  if (value.includes("extended")) return "extended";
  if (value.includes("basicwl")) return "basicwl";
  if (value.includes(":basic")) return "basic";
  if (value.includes("minimum")) return "minimum";
  return "en16931";
}

export function guidelineFor(profile: InvoiceProfile | undefined): string {
  return GUIDELINES[profile ?? "en16931"];
}

export function profileHasLines(profile: InvoiceProfile | undefined): boolean {
  return profile !== "minimum" && profile !== "basicwl";
}

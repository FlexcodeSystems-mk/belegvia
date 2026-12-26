import { checkVatId } from "./checks.js";

export type VatLookup = {
  ok: boolean;
  vatId: string;
  valid?: boolean;
  name?: string;
  address?: string;
  source: "format" | "vies";
  reason?: string;
};

export async function lookupVatId(value: string): Promise<VatLookup> {
  const format = checkVatId(value);
  if (!format.ok) {
    return { ok: false, vatId: format.vatId, source: "format", reason: format.reason };
  }

  const countryCode = format.vatId.slice(0, 2) === "GR" ? "EL" : format.vatId.slice(0, 2);
  const vatNumber = format.vatId.slice(2);
  try {
    const response = await fetch("https://ec.europa.eu/taxation_customs/vies/rest-api/check-vat-number", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ countryCode, vatNumber }),
    });
    if (!response.ok) {
      return {
        ok: true,
        vatId: format.vatId,
        source: "format",
        reason: "The live VAT service did not answer. Only the format was checked.",
      };
    }
    const body = (await response.json()) as { valid?: boolean; name?: string; address?: string };
    return {
      ok: Boolean(body.valid),
      vatId: format.vatId,
      valid: Boolean(body.valid),
      name: clean(body.name),
      address: clean(body.address),
      source: "vies",
      reason: body.valid ? undefined : "The VAT ID was not confirmed by the live VAT service.",
    };
  } catch {
    return {
      ok: true,
      vatId: format.vatId,
      source: "format",
      reason: "The live VAT service could not be reached. Only the format was checked.",
    };
  }
}

function clean(value: string | undefined): string | undefined {
  if (!value || value === "---") return undefined;
  return value;
}

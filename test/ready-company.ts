import type { FastifyInstance } from "fastify";
import type { TenantStore } from "../src/tenant/store.js";
import type { Session } from "../src/tenant/store.js";

export async function readyCompany(app: FastifyInstance, headers: { authorization: string }) {
  await app.inject({
    method: "POST",
    url: "/company/profile",
    headers,
    payload: {
      street: "Markt 1",
      postcode: "40213",
      city: "Duesseldorf",
      country: "DE",
      vatId: "DE123456789",
      taxNumber: "133/1234/5678",
    },
  });
  await app.inject({
    method: "POST",
    url: "/company/bank",
    headers,
    payload: { iban: "DE89370400440532013000", bic: "COBADEFFXXX" },
  });
}

export function readyStore(store: TenantStore, session: Session) {
  store.setCompanyProfile(session, {
    street: "Markt 1",
    postcode: "40213",
    city: "Duesseldorf",
    country: "DE",
    vatId: "DE123456789",
  });
  store.setCompanyBank(session, "DE89370400440532013000", "COBADEFFXXX");
}

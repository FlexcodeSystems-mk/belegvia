import path from "node:path";
import { connectPostgres } from "../tenant/postgres.js";
import { SessionStore } from "../tenant/sessions.js";
import { TenantStore } from "../tenant/store.js";
import { officialValidatorReady, validateOfficialXml } from "../validation/official.js";
import { BRAND } from "../brand.js";
import { buildApp } from "./app.js";
import { loadExtension } from "./extension.js";
import { corePreflight } from "./preflight.js";

if (!officialValidatorReady()) {
  throw new Error("The official validator is not installed. Run npm run install-validator.");
}
await validateOfficialXml("<warmup/>");
const dataDir = path.join(process.cwd(), "data");
const extension = await loadExtension({ dataDir });
if (extension && process.env.INTERNAL_APP == null) process.env.INTERNAL_APP = "1";
const store = extension ? extension.createStore(dataDir) : new TenantStore(dataDir);
const sessions = new SessionStore(path.join(dataDir, "sessions.json"));
const postgres = await connectPostgres(store, sessions);
if (!postgres && process.env.DATABASE_URL && process.env.NODE_ENV === "production") {
  throw new Error("DATABASE_URL did not answer. The published app needs its database.");
}
if (!postgres && extension && process.env.NODE_ENV === "production") {
  throw new Error("DATABASE_URL did not answer. The published app needs its database.");
}
const app = await buildApp(store, sessions, extension);
const port = Number(process.env.PORT ?? 3000);
const host = process.env.HOST ?? (process.env.NODE_ENV === "production" ? "0.0.0.0" : "127.0.0.1");
await app.listen({ port, host });
const edition = extension ? BRAND.cloud : BRAND.community;
console.log(`${edition} listening on http://${host}:${port} (${postgres ? "postgresql" : "file store"})`);

const shutdown = async () => {
  try {
    await app.close();
    await postgres?.close();
  } finally {
    process.exit(0);
  }
};
process.once("SIGTERM", shutdown);
process.once("SIGINT", shutdown);

// Say at start what is missing for a live server. The full list: npm run preflight
for (const item of [...corePreflight(), ...(extension?.preflight?.() ?? [])]) {
  if (item.level !== "ok") console.warn(`${item.level === "blocker" ? "Not ready" : "Note"}: ${item.text}`);
}

await extension?.start?.({ app, store });

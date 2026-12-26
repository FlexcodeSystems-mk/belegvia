// Says whether this server is ready to go live, from its settings and what is installed.
// Run with the same environment the server will have:   npm run preflight
// Exit code 1 when something blocks going live.
import { existsSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = path.resolve(import.meta.dirname, "..");
process.chdir(root);
const { corePreflight, printPreflight } = await import("../src/server/preflight.ts");
const items = corePreflight(process.env, root);
// The hosted edition, where present, adds its own checks.
const addOn = path.join(root, "enterprise", "src", "preflight.ts");
const cloud = existsSync(addOn);
if (cloud) items.push(...(await import(pathToFileURL(addOn).href)).cloudPreflight(process.env));
console.log(`Preflight for ${cloud ? "Belegvia Cloud" : "Belegvia Community"}${process.env.NODE_ENV === "production" ? " (production)" : " (not production: set NODE_ENV=production to check as a live server)"}\n`);
const result = printPreflight(items);
console.log(`\n${result.blockers} blocker(s), ${result.warnings} warning(s).${result.blockers ? " Do not go live yet." : " Nothing blocks going live."}`);
process.exit(result.blockers ? 1 : 0);

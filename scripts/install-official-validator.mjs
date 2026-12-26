import { spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { Readable } from "node:stream";

const root = path.resolve(import.meta.dirname, "..");
const cache = process.env.OFFICIAL_VALIDATOR_DIR || path.join(root, ".pipeline");
// The versions live in one file, which the app also shows in the settings.
const versions = JSON.parse(readFileSync(path.join(root, "validator-versions.json"), "utf8"));
const validatorUrl = versions.validatorUrl;
const configUrl = versions.configUrl;

mkdirSync(cache, { recursive: true });
const jar = path.join(cache, `validator-${versions.validator}-standalone.jar`);
const zip = path.join(cache, "xrechnung-config.zip");
const configDir = path.join(cache, "config");
await download(validatorUrl, jar);
await download(configUrl, zip);
if (!findFile(configDir, "scenarios.xml")) {
  mkdirSync(configDir, { recursive: true });
  const unzip = spawnSync("unzip", ["-o", zip, "-d", configDir], { encoding: "utf8" });
  if (unzip.status !== 0) {
    console.error(unzip.stderr || unzip.stdout);
    process.exit(1);
  }
}
if (!findFile(configDir, "scenarios.xml")) {
  console.error("scenarios.xml was not found in the validator configuration.");
  process.exit(1);
}
console.log(`Official validator ready in ${cache}`);

async function download(url, target) {
  if (existsSync(target)) return;
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed: ${url}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target));
}

function findFile(dir, name) {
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

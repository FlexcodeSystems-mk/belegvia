import { spawnSync } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync } from "node:fs";
import { pipeline } from "node:stream/promises";
import path from "node:path";
import { Readable } from "node:stream";

const root = path.resolve(import.meta.dirname, "..");
const cache = path.join(root, ".pipeline");
const sampleUbl = "https://projekte.kosit.org/xrechnung/xrechnung-testsuite/-/raw/master/src/test/business-cases/standard/01.01a-INVOICE_ubl.xml";
const sampleCii = "https://projekte.kosit.org/xrechnung/xrechnung-testsuite/-/raw/master/src/test/business-cases/standard/01.01a-INVOICE_uncefact.xml";

const installed = spawnSync("node", [path.join(root, "scripts", "install-official-validator.mjs")], { encoding: "utf8" });
if (installed.status !== 0) {
  console.error(installed.stderr || installed.stdout);
  process.exit(1);
}
const jar = path.join(cache, "validator-1.6.3-standalone.jar");
const configDir = path.join(cache, "config");

const scenarios = findFile(configDir, "scenarios.xml");
if (!scenarios) {
  console.error("scenarios.xml was not found in the validator configuration.");
  process.exit(1);
}
const repository = path.dirname(scenarios);

const generated = spawnSync("node", ["--import", "tsx", path.join(root, "scripts", "write-xrechnung.mjs")], {
  cwd: root,
  encoding: "utf8",
});
if (generated.status !== 0) {
  console.error(generated.stderr || generated.stdout);
  process.exit(1);
}

const officialUbl = path.join(cache, "official-ubl.xml");
const officialCii = path.join(cache, "official-cii.xml");
await download(sampleUbl, officialUbl);
await download(sampleCii, officialCii);

const files = [
  officialUbl,
  officialCii,
  path.join(cache, "ours-ubl.xml"),
  path.join(cache, "ours-cii.xml"),
];

let failed = false;
for (const file of files) {
  const result = spawnSync("java", ["-jar", jar, "-s", scenarios, "-r", repository, file], {
    encoding: "utf8",
  });
  const output = `${result.stdout}\n${result.stderr}`;
  const accepted = result.status === 0 && /Validation successful/.test(output) && /Rejected:\s+0/.test(output);
  console.log(`\n${path.basename(file)}: exit ${result.status}`);
  console.log(output.trim().split("\n").slice(-12).join("\n"));
  if (result.status !== 0 || !accepted) failed = true;
}

if (failed) {
  console.error("Official validator comparison failed.");
  process.exit(1);
}
console.log("Official validator comparison passed.");

async function download(url, target) {
  if (existsSync(target)) return;
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`Download failed: ${url}`);
  await pipeline(Readable.fromWeb(response.body), createWriteStream(target));
}

function findFile(dir, name) {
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

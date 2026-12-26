// Runs every check of the project, one after the other, and prints one line per check at the end.
//   npm run check-all
// Set TEST_DATABASE_URL to include the database tests. Install the accessibility scanner for the
// browser step with: npm install --no-save axe-core
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const results = [];

function step(name, command, args, options = {}) {
  const started = Date.now();
  process.stdout.write(`\n=== ${name}\n`);
  const run = spawnSync(command, args, { cwd: root, encoding: "utf8", env: process.env, maxBuffer: 256 * 1024 * 1024, ...options });
  const output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  const ok = run.status === 0 && (options.expect ? options.expect(output) : true);
  // On success only the last lines are of interest. On failure everything that helps is shown.
  const lines = output.trim().split("\n");
  console.log((ok ? lines.slice(-3) : lines.filter((line) => /not ok|FAIL|INVALID|error|Error|BLOCKER/.test(line)).slice(0, 25).concat(lines.slice(-6))).join("\n"));
  const note = options.note ? options.note(output) : "";
  results.push({ name, ok, seconds: Math.round((Date.now() - started) / 1000), note });
  return ok;
}

step("Types", "npx", ["tsc", "-p", "tsconfig.json", "--noEmit"]);
step("Tests with the official validator", npm, ["test"], {
  note: (output) => `${/# pass (\d+)/.exec(output)?.[1] ?? "?"} passed, ${/# skipped (\d+)/.exec(output)?.[1] ?? "0"} skipped${process.env.TEST_DATABASE_URL ? "" : " (database tests need TEST_DATABASE_URL)"}`,
});
step("PDF/A-3 and reduced profiles", npm, ["run", "format-check"], { note: (output) => /All \d+ files are valid\./.exec(output)?.[0] ?? "" });
const before = ["docs/openapi.json", "enterprise/docs/openapi-cloud.json"].filter((file) => existsSync(path.join(root, file))).map((file) => [file, readFileSync(path.join(root, file), "utf8")]);
step("API description is up to date", npm, ["run", "openapi"], {
  expect: () => before.every(([file, text]) => readFileSync(path.join(root, file), "utf8") === text),
  note: () => (before.every(([file, text]) => readFileSync(path.join(root, file), "utf8") === text) ? "" : "the file changed: commit it"),
});
if (step("Build", npm, ["run", "build"])) {
  step("Browser run, both languages, accessibility", "node", ["scripts/browser-check.mjs"], {
    note: (output) => `${(output.match(/^pass /gm) ?? []).length} checks${/scan is skipped/.test(output) ? ", accessibility scan skipped (axe-core not installed)" : ""}`,
  });
}
step("Known vulnerabilities in the packages that ship", npm, ["audit", "--omit=dev", "--audit-level=high"]);
if (existsSync(path.join(root, "scripts", "export-community.mjs")) && existsSync(path.join(root, "enterprise"))) {
  const target = path.join(mkdtempSync(path.join(os.tmpdir(), "kb-export-")), "community");
  step("Public export is clean (no private code, no paid screens)", "node", ["scripts/export-community.mjs", target], { note: (output) => /\d+ files/.exec(output)?.[0] ?? "" });
  rmSync(path.dirname(target), { recursive: true, force: true });
}
step("Go-live settings (information only)", "node", ["-e", "const r=require('node:child_process').spawnSync('node',['--import','tsx','scripts/preflight.mjs'],{encoding:'utf8'});process.stdout.write(r.stdout||'')"], { note: (output) => /\d+ blocker\(s\), \d+ warning\(s\)/.exec(output)?.[0] ?? "" });

console.log("\n=== Summary");
for (const result of results) console.log(`${result.ok ? "pass" : "FAIL"}  ${result.name}  (${result.seconds}s)${result.note ? `  ${result.note}` : ""}`);
const failed = results.filter((result) => !result.ok).length;
console.log(failed ? `\n${failed} check(s) failed.` : "\nEverything passed.");
process.exit(failed ? 1 : 0);

import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const modulesDir = path.join(root, "node_modules");

const allowed = new Set([
  "MIT",
  "MIT-0",
  "ISC",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "0BSD",
  "Apache-2.0",
  "Unlicense",
  "BlueOak-1.0.0",
  "Zlib",
  "Python-2.0",
  "CC0-1.0",
]);

const refused = [
  "GPL",
  "AGPL",
  "LGPL",
  "MPL",
  "EUPL",
  "SSPL",
  "BUSL",
  "Saxon",
];

function readLicense(pkg) {
  let license = pkg.license ?? pkg.licenses;
  if (Array.isArray(license)) {
    license = license.map((item) => (typeof item === "string" ? item : item.type)).join(" OR ");
  } else if (license && typeof license === "object") {
    license = license.type;
  }
  return license ? String(license) : "";
}

function tokens(license) {
  return license
    .replace(/[()]/g, " ")
    .split(/\s+(?:OR|AND)\s+|\s*\/\s*/i)
    .map((item) => item.trim())
    .filter(Boolean);
}

function isAllowed(license) {
  if (!license) return false;
  const parts = tokens(license);
  if (/\bOR\b|\//i.test(license)) {
    return parts.some((part) => allowed.has(part));
  }
  return parts.every((part) => allowed.has(part));
}

function isRefused(license) {
  const upper = license.toUpperCase();
  return refused.some((name) => {
    if (name === "Saxon") return upper.includes("SAXON");
    const pattern = new RegExp(`(^|[^A-Z])${name}([^A-Z]|$)`);
    return pattern.test(upper);
  });
}

function walk(dir, found) {
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (!entry.isDirectory() || entry.name === ".bin") continue;
    const full = path.join(dir, entry.name);
    if (entry.name.startsWith("@")) {
      walk(full, found);
      continue;
    }
    const pkgPath = path.join(full, "package.json");
    if (fs.existsSync(pkgPath)) {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf8"));
      found.push({
        name: pkg.name ?? entry.name,
        version: pkg.version ?? "",
        license: readLicense(pkg),
        dir: full,
      });
    }
    const nested = path.join(full, "node_modules");
    if (fs.existsSync(nested)) walk(nested, found);
  }
}

// Only what the project installs is checked: the packages named in package-lock.json. A package someone
// added by hand for a local check (npm install --no-save, shown as "extraneous" by npm ls) is no part of
// the product and is neither checked nor listed. Without a lock file every installed package is checked.
function lockedDirs() {
  const lockPath = path.join(root, "package-lock.json");
  if (!fs.existsSync(lockPath)) return undefined;
  const lock = JSON.parse(fs.readFileSync(lockPath, "utf8"));
  if (!lock.packages) return undefined;
  return new Set(Object.keys(lock.packages).filter((key) => key.startsWith("node_modules/")).map((key) => path.join(root, key)));
}

const installed = [];
walk(modulesDir, installed);
const locked = lockedDirs();
const packages = locked ? installed.filter((pkg) => locked.has(pkg.dir)) : installed;
const extraneous = locked ? installed.filter((pkg) => !locked.has(pkg.dir)) : [];

const failures = [];
for (const pkg of packages) {
  if (!pkg.license) {
    failures.push(`${pkg.name}@${pkg.version}: missing licence`);
    continue;
  }
  if (isRefused(pkg.license) && !isAllowed(pkg.license)) {
    failures.push(`${pkg.name}@${pkg.version}: refused licence ${pkg.license}`);
    continue;
  }
  if (!isAllowed(pkg.license)) {
    failures.push(`${pkg.name}@${pkg.version}: licence not allowed: ${pkg.license}`);
  }
}

const notices = packages
  .slice()
  .sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version))
  .map((pkg) => `${pkg.name}@${pkg.version} - ${pkg.license || "UNKNOWN"}`)
  .join("\n");
fs.writeFileSync(path.join(root, "THIRD-PARTY-NOTICES.txt"), `${notices}\n`);

if (failures.length) {
  console.error("Licence check failed:");
  for (const failure of failures) console.error(`- ${failure}`);
  process.exit(1);
}

console.log(`Licence check passed for ${packages.length} packages.`);
if (extraneous.length) {
  console.log(`Not checked, because package-lock.json does not name them: ${extraneous.map((pkg) => `${pkg.name}@${pkg.version} (${pkg.license || "no licence"})`).join(", ")}.`);
}

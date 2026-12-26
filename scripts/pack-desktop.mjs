import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";

const root = process.cwd();
const target = path.join(root, "dist", "desktop");
mkdirSync(target, { recursive: true });
for (const name of ["src", "public", "legal", "assets", "desktop", "package.json", "tsconfig.json"]) {
  cpSync(path.join(root, name), path.join(target, name), { recursive: true });
}
writeFileSync(path.join(target, "README.txt"), "Desktop package. Run the start file for this system after npm install.\n");
console.log(`Desktop package written to ${target}`);

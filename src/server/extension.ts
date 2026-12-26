import type { FastifyInstance } from "fastify";
import type { TenantStore } from "../tenant/store.js";
import type { AppContext } from "./context.js";
import type { PreflightItem } from "./preflight.js";

// An add-on package that extends the free edition. The hosted edition is one.
// The free edition runs without any: every feature it needs is in this repository.
export type Extension = {
  name: "enterprise";
  features: string[];
  // The add-on brings its own data store class, built on the free one.
  createStore(dataDir?: string): TenantStore;
  // Adds routes and fills ctx.hooks.
  register(app: FastifyInstance, ctx: AppContext): Promise<void> | void;
  // What this add-on needs before going live.
  preflight?(): PreflightItem[];
  // Starts background work after the server listens.
  start?(runtime: { app: FastifyInstance; store: TenantStore }): Promise<void> | void;
};

export type ExtensionOptions = { dataDir?: string };

// Looks for the add-on next to this code. Not found means this is the free edition.
export async function loadExtension(options: ExtensionOptions = {}): Promise<Extension | undefined> {
  const location = new URL("../../enterprise/src/index.js", import.meta.url).href;
  let loaded: { createExtension?: (options: ExtensionOptions) => Extension };
  try {
    loaded = await import(location);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === "ERR_MODULE_NOT_FOUND" && String((error as Error).message).includes("enterprise")) return undefined;
    throw error;
  }
  if (typeof loaded.createExtension !== "function") throw new Error("The add-on package has no createExtension export.");
  return loaded.createExtension(options);
}

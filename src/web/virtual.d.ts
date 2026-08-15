/**
 * The reference data, inlined at build time by `scripts/build-web.mjs` from the
 * same `data/` directory the CLI reads at runtime.
 */
declare module "virtual:datasets" {
  export const awards: Array<{ name: string; data: unknown }>;
  export const holidays: Array<{ name: string; data: unknown }>;
}

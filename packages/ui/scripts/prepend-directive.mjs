import { readFile, writeFile } from "node:fs/promises";

/**
 * Prepends the `"use client"` directive to the built entry point.
 *
 * tsup's `banner` option inserts text after the import statements rather than before
 * them, so a directive written that way is inert — the module has already begun. A
 * directive must be the very first statement in the file to take effect, which is why
 * this is done as an explicit post-build step rather than as bundler configuration.
 *
 * The whole package is a client module because its primitives use React hooks and the
 * table layer depends on `useSyncExternalStore`. Without this, a Server Component that
 * imports a single presentational primitive fails the Next.js build.
 */
const ENTRY = new URL("../dist/index.js", import.meta.url);
const DIRECTIVE = '"use client";\n';

const source = await readFile(ENTRY, "utf8");
if (source.startsWith(DIRECTIVE)) {
  process.stdout.write("use client directive already present\n");
} else {
  await writeFile(ENTRY, DIRECTIVE + source, "utf8");
  process.stdout.write("prepended use client directive\n");
}

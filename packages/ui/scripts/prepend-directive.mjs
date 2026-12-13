import { readFile, writeFile } from "node:fs/promises";

const ENTRY = new URL("../dist/index.js", import.meta.url);
const DIRECTIVE = '"use client";\n';

const source = await readFile(ENTRY, "utf8");
if (source.startsWith(DIRECTIVE)) {
  process.stdout.write("use client directive already present\n");
} else {
  await writeFile(ENTRY, DIRECTIVE + source, "utf8");
  process.stdout.write("prepended use client directive\n");
}

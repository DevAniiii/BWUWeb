/**
 * CSV generation.
 *
 * Exports of academic records are opened in Excel by administrative staff, and two
 * classes of bug make that actively dangerous rather than merely untidy:
 *
 * 1. **Structural breakage.** A name containing a comma, a quote or a newline shifts
 *    every subsequent column, so the exported register silently mismatches its
 *    headers. Exporting "Sharma, Anil" as a bare field is the canonical example.
 *
 * 2. **CSV injection.** A field beginning `=`, `+`, `-` or `@` is interpreted as a
 *    *formula* by Excel and by Google Sheets. A student whose name is
 *    `=HYPERLINK("http://attacker.example","Click")` therefore becomes an active
 *    payload in the spreadsheet of every administrator who opens the export. This is
 *    a well-documented attack on exactly this kind of institutional reporting, and
 *    prefixing the cell with a single quote neutralises it while leaving the visible
 *    text unchanged.
 *
 * Both are handled here, in one place, so no export can forget them.
 */

/** Characters Excel treats as the start of a formula. */
const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

/**
 * Escapes one cell for CSV.
 *
 * Order matters: the formula guard must run before quoting, otherwise the added
 * apostrophe would itself be quoted and appear in the cell.
 */
export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";

  /**
   * Only primitives are stringified directly. An object reaching here is a programming
   * error — a column accessor returned a document instead of a field — and `String(obj)`
   * would silently write `[object Object]` into a cell that an administrator then reads as
   * a name. Surfacing the mistake is more useful than hiding it.
   */
  let text: string;
  if (typeof value === "string") {
    text = value;
  } else if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint") {
    text = String(value);
  } else if (value instanceof Date) {
    text = value.toISOString();
  } else {
    throw new TypeError("A CSV cell was given a non-primitive value; a column accessor probably returned a document");
  }

  if (text.length > 0 && FORMULA_PREFIXES.includes(text[0])) {
    // Prefix with an apostrophe: spreadsheets treat the remainder as literal text and
    // do not display the apostrophe itself.
    text = `'${text}`;
  }

  // RFC 4180: a field containing a quote is escaped by doubling it, and any field
  // containing a quote, comma or line break is wrapped in quotes.
  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

/** Joins one row. */
export function toCsvRow(values: readonly unknown[]): string {
  return values.map(escapeCsvCell).join(",");
}

export interface CsvColumn<Row> {
  readonly header: string;
  readonly value: (row: Row) => unknown;
}

/**
 * Builds a complete CSV document.
 *
 * A UTF-8 BOM is emitted so Excel on Windows detects the encoding; without it,
 * Devanagari and other non-ASCII names arrive as mojibake, which for an academic
 * export is a correctness problem rather than a cosmetic one.
 */
export function buildCsv<Row>(
  columns: ReadonlyArray<CsvColumn<Row>>,
  rows: readonly Row[],
  options: { readonly bom?: boolean } = {},
): string {
  const header = toCsvRow(columns.map((column) => column.header));
  const body = rows.map((row) => toCsvRow(columns.map((column) => column.value(row))));
  const bom = options.bom === false ? "" : "\uFEFF";
  return `${bom}${[header, ...body].join("\r\n")}\r\n`;
}

/**
 * Neutralises a user-supplied string for use in a `Content-Disposition` filename.
 *
 * A filename is placed in a response header, so an unescaped quote or newline is a
 * header-injection vector. Only a conservative character set is permitted; everything
 * else becomes a hyphen.
 */
export function safeFileName(base: string, extension = "csv"): string {
  const cleaned = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  const stamp = new Date().toISOString().slice(0, 10);
  return `${cleaned.length > 0 ? cleaned : "export"}-${stamp}.${extension}`;
}


const FORMULA_PREFIXES = ["=", "+", "-", "@", "\t", "\r"];

export function escapeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return "";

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
    text = `'${text}`;
  }

  if (/[",\n\r]/.test(text)) {
    return `"${text.replace(/"/g, '""')}"`;
  }
  return text;
}

export function toCsvRow(values: readonly unknown[]): string {
  return values.map(escapeCsvCell).join(",");
}

export interface CsvColumn<Row> {
  readonly header: string;
  readonly value: (row: Row) => unknown;
}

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

export function safeFileName(base: string, extension = "csv"): string {
  const cleaned = base
    .normalize("NFKD")
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  const stamp = new Date().toISOString().slice(0, 10);
  return `${cleaned.length > 0 ? cleaned : "export"}-${stamp}.${extension}`;
}

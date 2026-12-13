import { describe, expect, it } from "vitest";
import { booleanQueryParamSchema } from "./common/primitives.js";

describe("booleanQueryParamSchema", () => {
  it("treats the string 'false' as false", () => {
    expect(booleanQueryParamSchema.parse("false")).toBe(false);
  });
  it("treats 'true' as true", () => {
    expect(booleanQueryParamSchema.parse("true")).toBe(true);
  });
  it("accepts real booleans", () => {
    expect(booleanQueryParamSchema.parse(true)).toBe(true);
    expect(booleanQueryParamSchema.parse(false)).toBe(false);
  });
  it("accepts 1 and 0", () => {
    expect(booleanQueryParamSchema.parse("1")).toBe(true);
    expect(booleanQueryParamSchema.parse("0")).toBe(false);
  });
  it("rejects a typo instead of silently becoming true", () => {
    expect(() => booleanQueryParamSchema.parse("no")).toThrow();
  });
});

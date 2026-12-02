/** The published cases in src/data/validation.ts. */

import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { CASES } from "../src/data/validation.ts";
import {
  checkLabel,
  coverage,
  expectationName,
  loadCases,
  markdownReport,
  validate,
  type Case,
} from "../src/validation.ts";

const checks = validate();

test.each(checks.filter((c) => c.passed !== null).map((c) => [`${c.case.id}: ${expectationName(c.expectation)}`, c] as const))(
  "reproduces %s",
  (_, check) => {
    const { low, high } = check.expectation;
    expect(check.passed, `${check.calculated} is outside ${low} to ${high}`).toBe(true);
  },
);

test("unjudged comparisons are measurements, or say why they are not judged", () => {
  for (const check of checks.filter((c) => c.passed === null)) {
    expect(check.case.kind === "measured" || check.expectation.basis.includes("not judged"), check.case.id).toBe(true);
    expect(checkLabel(check)).toBe("info");
  }
});

test("every case has a source, a locator and a link, and a unique id", () => {
  for (const c of CASES) {
    expect(c.source.length, c.id).toBeGreaterThan(0);
    expect(c.locator.length, c.id).toBeGreaterThan(0);
    expect(c.url, c.id).toMatch(/^https:\/\//);
  }
  expect(new Set(CASES.map((c) => c.id)).size).toBe(CASES.length);
});

test("coverage does not overclaim", () => {
  const status = coverage(checks);
  expect(status["dewaard-1995"]).toMatch(/^Not validated, as none of the measured rates/);
  expect(status["norsok-m506"]).toBe("Matches other software, but not yet any published rate");
  // Without author or measured cases, a passing rate only matches other software.
  const thirdParty = checks.filter((c) => c.case.kind !== "author" && c.case.kind !== "measured");
  expect(coverage(thirdParty)["dewaard-1991"]).toMatch(/other software/);
});

test("a wrong result fails its case", () => {
  const broken = checks.map((c) =>
    c.case.id === "dwlm1991-nomogram" ? { ...c, calculated: c.calculated * 2, passed: false } : c,
  );
  expect(coverage(broken)["dewaard-1991"]).toBe("FAILS a published case");
  expect(markdownReport(broken)).toContain("**FAIL**");
});

test("the committed report is current", () => {
  const committed = readFileSync(new URL("../docs/VALIDATION.md", import.meta.url), "utf8");
  expect(committed, "run `npm run report`").toBe(markdownReport(checks));
});

test("bad case data fails clearly", () => {
  const base = CASES[0] as Case;
  const withExpect = (expect: Case["expect"]): Case => ({ ...base, expect });
  expect(() => loadCases([{ ...base, kind: "guess" as Case["kind"] }])).toThrow(/unknown kind 'guess'/);
  expect(() => loadCases([withExpect([{ quantity: "x", printed: 1, basis: "", low: 0 }])])).toThrow(
    /needs both low and high/,
  );
  expect(() => loadCases([withExpect([{ quantity: "x", printed: 5, basis: "", low: 0, high: 1 }])])).toThrow(
    /interval excludes the printed value/,
  );
  expect(() => validate([withExpect([{ quantity: "scale_facter", printed: 1, basis: "" }])])).toThrow(
    /dewaard-1991 has no result named scale_facter/,
  );
});

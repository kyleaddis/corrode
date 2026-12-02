/**
 * corrode must give pycorr's answers. The reference data comes from running
 * pycorr (`npm run reference`); see scripts/reference.py for the inputs.
 */

import { readFileSync } from "node:fs";
import { describe as group, expect, test } from "vitest";
import { compare, describe, InputError, listModels, polarization, predict } from "../src/index.ts";
import { coverage, validate } from "../src/validation.ts";

/** Same IEEE arithmetic, but libm and V8 may differ in the last bit of exp, log and pow. */
const RELATIVE = 1e-11;

interface PredictCase {
  model: string;
  inputs: Record<string, never>;
  result?: {
    model_id: string;
    rate_mm_per_year: number;
    rate_mpy: number;
    components: Record<string, number>;
    warnings: string[];
  };
  input_errors?: Record<string, string>;
}

const reference = JSON.parse(
  readFileSync(new URL("fixtures/pycorr-reference.json", import.meta.url), "utf8"),
);

function expectClose(actual: number, expected: number, what: string): void {
  const tolerance = RELATIVE * Math.max(Math.abs(actual), Math.abs(expected));
  if (!(Math.abs(actual - expected) <= tolerance)) {
    throw new Error(`${what}: ${actual} differs from pycorr's ${expected}`);
  }
}

function expectSeriesClose(actual: readonly number[], expected: readonly number[], what: string): void {
  expect(actual.length, what).toBe(expected.length);
  actual.forEach((value, k) => expectClose(value, expected[k] as number, `${what}[${k}]`));
}

function expectResultsMatch(
  actual: ReturnType<typeof predict>,
  expected: NonNullable<PredictCase["result"]>,
  what: string,
): void {
  expect(actual.model_id).toBe(expected.model_id);
  expectClose(actual.rate_mm_per_year, expected.rate_mm_per_year, `${what} rate`);
  expectClose(actual.rate_mpy, expected.rate_mpy, `${what} rate_mpy`);
  // Same components, in the same order, so pages list them the same way.
  expect(Object.keys(actual.components), what).toEqual(Object.keys(expected.components));
  for (const [name, value] of Object.entries(expected.components)) {
    expectClose(actual.components[name] as number, value, `${what} ${name}`);
  }
  expect(actual.warnings, what).toEqual(expected.warnings);
}

test("every model is described as pycorr describes it", () => {
  expect(listModels().map((m) => m.id)).toEqual(Object.keys(reference.describe));
  for (const model of listModels()) {
    expect(describe(model.id)).toEqual(reference.describe[model.id]);
  }
});

group("predict matches pycorr", () => {
  const cases = reference.predict as PredictCase[];
  test.each(cases.map((c, k) => [`${c.model} #${k}`, c] as const))("%s", (name, c) => {
    if (c.result) {
      expectResultsMatch(predict(c.model, c.inputs), c.result, name);
    } else {
      let error: unknown;
      try {
        predict(c.model, c.inputs);
      } catch (caught) {
        error = caught;
      }
      expect(error).toBeInstanceOf(InputError);
      expect((error as InputError).errors).toEqual(c.input_errors);
    }
  });
});

test("polarization curves match pycorr", () => {
  for (const c of reference.polarization) {
    const actual = polarization(c.model, c.inputs, c.potentials);
    const expected = c.result;
    const what = `${JSON.stringify(c.inputs)} at ${JSON.stringify(c.potentials)}`;
    expect(Object.keys(actual.cathodic), what).toEqual(Object.keys(expected.cathodic));
    expect(Object.keys(actual.anodic), what).toEqual(Object.keys(expected.anodic));
    expectSeriesClose(actual.potentials_v, expected.potentials_v, `${what} potentials`);
    for (const series of ["cathodic", "anodic"] as const) {
      for (const [name, values] of Object.entries(expected[series])) {
        expectSeriesClose(actual[series][name] as number[], values as number[], `${what} ${name}`);
      }
    }
    expectSeriesClose(actual.total_cathodic_a_m2, expected.total_cathodic_a_m2, `${what} total cathodic`);
    expectSeriesClose(actual.total_anodic_a_m2, expected.total_anodic_a_m2, `${what} total anodic`);
    // The net current crosses zero, so compare it against the size of its parts.
    actual.net_a_m2.forEach((net, k) => {
      const scale = Math.max(expected.total_anodic_a_m2[k], expected.total_cathodic_a_m2[k]);
      expect(Math.abs(net - expected.net_a_m2[k]), `${what} net[${k}]`).toBeLessThanOrEqual(RELATIVE * scale);
    });
    expectClose(actual.corrosion_potential_v, expected.corrosion_potential_v, `${what} Ecorr`);
    expectClose(actual.corrosion_current_a_m2, expected.corrosion_current_a_m2, `${what} icorr`);
    expect(actual.reference_electrode).toBe(expected.reference_electrode);
    expect(actual.warnings).toEqual(expected.warnings);
  }
});

test("compare matches pycorr, including why models were skipped", () => {
  for (const c of reference.compare) {
    if (c.input_errors) {
      expect(() => compare(c.inputs)).toThrow(InputError);
      continue;
    }
    const actual = compare(c.inputs);
    expect(Object.keys(actual.results)).toEqual(Object.keys(c.results));
    for (const [id, result] of Object.entries(c.results)) {
      expectResultsMatch(actual.results[id] as ReturnType<typeof predict>, result as never, id);
    }
    expect(actual.skipped).toEqual(c.skipped);
  }
});

test("validation gives pycorr's checks and coverage", () => {
  const checks = validate();
  const expected = reference.validation.checks;
  expect(checks.length).toBe(expected.length);
  checks.forEach((check, k) => {
    const e = expected[k];
    expect(check.case.id).toBe(e.case);
    expect(check.expectation.quantity).toBe(e.quantity);
    expect(check.expectation.potential_v ?? null).toBe(e.potential_v);
    expectClose(check.calculated, e.calculated, `${e.case} ${e.quantity}`);
    expect(check.passed).toBe(e.passed);
  });
  expect(coverage(checks)).toEqual(reference.validation.coverage);
});

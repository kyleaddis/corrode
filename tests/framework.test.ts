/** The framework: inputs, errors, the model list, formatting and units. */

import { expect, test } from "vitest";
import {
  compare,
  describe,
  formatG,
  getModel,
  InputError,
  listModels,
  mmPerYearToMpy,
  predict,
  pressureToBar,
  temperatureToCelsius,
  UnknownModelError,
} from "../src/index.ts";
import { formatThousands } from "../src/format.ts";
import { expectApprox, inputErrorOf } from "./helpers.ts";

const BASE = { temperature_c: 25, pressure_bar: 1.0, co2_mol_percent: 100.0 };

test("models are listed by id", () => {
  expect(listModels().map((m) => m.id)).toEqual(["dewaard-1991", "dewaard-1995", "freecorp", "norsok-m506"]);
});

test.each([
  [{ temperature_c: 0 }, "temperature_c", "must be greater than 0"],
  [{ temperature_c: 151 }, "temperature_c", "must be at most 150"],
  [{ pressure_bar: -1 }, "pressure_bar", "must be greater than 0"],
  [{ co2_mol_percent: 101 }, "co2_mol_percent", "must be at most 100"],
  [{ temperature_c: "hot" }, "temperature_c", "must be a number"],
  [{ temperature_c: true }, "temperature_c", "must be a number"],
  [{ temperature_c: Number.POSITIVE_INFINITY }, "temperature_c", "must be finite"],
  [{ temperature_c: null }, "temperature_c", "required"],
  [{ apply_scale: "yes" }, "apply_scale", "must be true or false"],
  [{ colour: "red" }, "colour", "unknown input"],
] as const)("invalid input %o", (changes, name, problem) => {
  const error = inputErrorOf(() => predict("dewaard-1991", { ...BASE, ...changes }));
  expect(error.errors).toEqual({ [name]: problem });
  expect(error.message).toBe(`${name}: ${problem}`);
});

test("every problem is reported at once", () => {
  const error = inputErrorOf(() => predict("dewaard-1991", { x: 1, temperature_c: -1 }));
  expect(error.errors).toEqual({
    x: "unknown input",
    temperature_c: "must be greater than 0",
    pressure_bar: "required",
    co2_mol_percent: "required",
  });
  expect(error.message).toBe(
    "x: unknown input; temperature_c: must be greater than 0; pressure_bar: required; co2_mol_percent: required",
  );
});

test("compare skips models missing inputs, but rejects typos", () => {
  const result = compare(BASE);
  expect(Object.keys(result.results)).toEqual(["dewaard-1991"]);
  expect(result.skipped["dewaard-1995"]).toBe("velocity_m_s: required; diameter_m: required");
  expect(inputErrorOf(() => compare({ ...BASE, temprature_c: 25 })).errors).toEqual({
    temprature_c: "unknown input",
  });
  expect(Object.keys(compare(BASE, ["dewaard-1991"]).results)).toEqual(["dewaard-1991"]);
});

test("an unknown model is an error that lists the others", () => {
  expect(() => getModel("nope")).toThrow(UnknownModelError);
  expect(() => predict("nope", BASE)).toThrow(/available: dewaard-1991, dewaard-1995, freecorp, norsok-m506/);
});

test("describe gives each input a type, and says which models have curves", () => {
  const types = Object.fromEntries(describe("dewaard-1995").inputs.map((i) => [i.name, i.type]));
  expect(types.temperature_c).toBe("number");
  expect(types.apply_scale).toBe("boolean");
  expect(types.steel).toBe("choice");
  expect(listModels().filter((m) => describe(m.id).polarization).map((m) => m.id)).toEqual(["freecorp"]);
});

test("every result is JSON-ready", () => {
  const inputs = { ...BASE, velocity_m_s: 2, diameter_m: 0.1, ph: 4.5, wall_shear_stress_pa: 10 };
  for (const result of Object.values(compare(inputs).results)) {
    expect(JSON.parse(JSON.stringify(result))).toEqual(result);
  }
  expect(Object.keys(compare(inputs).results).length).toBe(4);
});

test("velocity is limited to 100 m/s and pressure to 1000 bar", () => {
  const flow = { ...BASE, diameter_m: 0.1 };
  inputErrorOf(() => predict("dewaard-1995", { ...flow, velocity_m_s: 101 }));
  predict("dewaard-1995", { ...flow, velocity_m_s: 100 });
  for (const id of ["dewaard-1991", "dewaard-1995", "freecorp"]) {
    const inputs = { ...BASE, velocity_m_s: 2, diameter_m: 0.1, pressure_bar: 1001 };
    const accepted = Object.fromEntries(
      Object.entries(inputs).filter(([name]) => getModel(id).inputs.some((s) => s.name === name)),
    );
    expect(inputErrorOf(() => predict(id, accepted)).errors).toHaveProperty("pressure_bar");
  }
  const norsok = { temperature_c: 60, ph: 4, wall_shear_stress_pa: 10, co2_fugacity_bar: 1001 };
  expect(inputErrorOf(() => predict("norsok-m506", norsok)).errors).toHaveProperty("co2_fugacity_bar");
});

test("formatG matches Python's %g", () => {
  const cases: [number, number | undefined, string][] = [
    [0, undefined, "0"],
    [1, undefined, "1"],
    [0.0005, undefined, "0.0005"],
    [0.00005, undefined, "5e-05"],
    [123456, undefined, "123456"],
    [1234567, undefined, "1.23457e+06"],
    [-2.5e-7, undefined, "-2.5e-07"],
    [20, 3, "20"],
    [0.0123456, 3, "0.0123"],
    [999.6, 3, "1e+03"],
    [-0.24, 4, "-0.24"],
    [6.30919, 8, "6.30919"],
    [1.23456789012, 8, "1.2345679"],
  ];
  for (const [x, precision, expected] of cases) expect(formatG(x, precision)).toBe(expected);
  expect(formatThousands(2104.4)).toBe("2,104");
  expect(formatThousands(999)).toBe("999");
  expect(formatThousands(1234567.8)).toBe("1,234,568");
});

test("unit conversions", () => {
  expectApprox(temperatureToCelsius(212, "F"), 100);
  expectApprox(temperatureToCelsius(373.15, "kelvin"), 100);
  expect(temperatureToCelsius(25, " C ")).toBe(25);
  expect(() => temperatureToCelsius(1, "R")).toThrow(/Unsupported temperature unit/);
  expectApprox(pressureToBar(14.5038, "psi"), 1, 1e-5);
  expectApprox(pressureToBar(1, "atm"), 1.01325);
  expect(() => pressureToBar(1, "torr")).toThrow(/Unsupported pressure unit/);
  expectApprox(mmPerYearToMpy(0.0254), 1);
});

test("InputError is an Error with the problems by input", () => {
  const error = new InputError({ a: "b" });
  expect(error).toBeInstanceOf(Error);
  expect(error.errors).toEqual({ a: "b" });
  expect(error.message).toBe("a: b");
});

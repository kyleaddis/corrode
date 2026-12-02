/** Hand calculations from the papers' equations, independent of corrode's code. */

import { expect, test } from "vitest";
import { co2FugacityCoefficient, predict, type Inputs } from "../src/index.ts";
import { expectApprox, inputErrorOf } from "./helpers.ts";

const BASE = { temperature_c: 25, pressure_bar: 1.0, co2_mol_percent: 100.0 };
const FLOW = { velocity_m_s: 2.0, diameter_m: 0.1 };
const LOG_F_25C = 0.0031 - 1.4 / 298.15; // log10 fugacity at 1 bar CO2, 25 °C

const run91 = (changes: Inputs = {}) => predict("dewaard-1991", { ...BASE, ...changes });
const run95 = (changes: Inputs = {}) => predict("dewaard-1995", { ...BASE, ...FLOW, ...changes });
const c = (result: ReturnType<typeof predict>, name: string) => result.components[name] as number;

test("the fugacity coefficient is capped at 250 bar", () => {
  expect(co2FugacityCoefficient(60, 400)).toBe(co2FugacityCoefficient(60, 250));
});

test("1991 hand calculation", () => {
  const result = run91({ ph: 4.5 });
  expectApprox(c(result, "base_rate_mm_per_year"), 10 ** (5.8 - 1710 / 298.15 + 0.67 * LOG_F_25C));
  expectApprox(c(result, "co2_ph"), 3.71 + 0.00417 * 25 - 0.5 * LOG_F_25C);
  // Eq 8: FeCO3 (5.4 - 0.66 log f) is below Fe3O4 (1.36 + 1307/T ...) at 25 °C
  expectApprox(c(result, "saturation_ph"), 5.4 - 0.66 * LOG_F_25C);
  expectApprox(c(result, "ph_factor"), 10 ** (0.32 * (c(result, "saturation_ph") - 4.5))); // Eq 9
  expectApprox(result.rate_mm_per_year, c(result, "base_rate_mm_per_year") * c(result, "ph_factor"));
});

test("1991 saturation pH switches to magnetite when hot", () => {
  const result = run91({ temperature_c: 80 });
  const logF = Math.log10(c(result, "co2_fugacity_bar"));
  expectApprox(c(result, "saturation_ph"), 1.36 + 1307 / 353.15 - 0.17 * logF);
});

test("1991 pH above saturation uses Eq 10 and warns", () => {
  const result = run91({ ph: 6.0 });
  const excess = 6.0 - c(result, "saturation_ph");
  expectApprox(c(result, "ph_factor"), 10 ** (-0.13 * excess ** 1.6));
  expect(result.warnings.some((w) => w.includes("very low CO2 pressures"))).toBe(true);
});

test("1991 pH factor is continuous and falls with pH", () => {
  const saturation = c(run91(), "saturation_ph");
  expectApprox(
    run91({ ph: saturation - 1e-9 }).rate_mm_per_year,
    run91({ ph: saturation + 1e-9 }).rate_mm_per_year,
  );
  const rates = [3.5, 4.5, 5.5, 6.5].map((ph) => run91({ ph }).rate_mm_per_year);
  expect(rates).toEqual([...rates].sort((a, b) => b - a));
});

test("1991 without a pH means saturated water", () => {
  expect(c(run91(), "ph_factor")).toBe(1);
});

test("1991 pH correction is not combined with scale", () => {
  const hot = { temperature_c: 120, pressure_bar: 10 };
  const scaled = run91({ ...hot, ph: 4.0 });
  expect(c(scaled, "scale_factor")).toBeLessThan(1);
  expect(c(scaled, "ph_factor")).toBe(1);
  expect(scaled.warnings.length).toBeGreaterThan(0);
  const bare = run91({ ...hot, ph: 4.0, apply_scale: false });
  expect(c(bare, "ph_factor")).toBeGreaterThan(1);
  expect(c(bare, "scale_factor")).toBe(1);
});

test("1991 scale factor is 1 below the scaling temperature", () => {
  const cool = run91({ temperature_c: 60 });
  expect(c(cool, "scaling_temperature_c")).toBeGreaterThan(60);
  expect(c(cool, "scale_factor")).toBe(1);
  const hot = run91({ temperature_c: 120 });
  const logF = Math.log10(c(hot, "co2_fugacity_bar"));
  expectApprox(c(hot, "scale_factor"), 10 ** (2400 / 393.15 - 0.6 * logF - 6.7));
});

test("1991 scaling temperature is left out when it does not exist", () => {
  const result = run91({ pressure_bar: 1e-11, co2_mol_percent: 10 });
  expect(result.components).not.toHaveProperty("scaling_temperature_c");
  expect(result.warnings.some((w) => w.includes("scaling temperature"))).toBe(true);
  expectApprox(c(run91(), "scaling_temperature_c"), 85.0, 0, 0.5);
});

test("1995 hand calculation", () => {
  // Eq 8 and Eq 10 with CO2 partial pressure (1 bar here, so log terms vanish)
  const phCo2 = 3.82 + 0.00384 * 25;
  const vr = 10 ** (4.93 - 1119 / 298.15 - 0.34 * (3.8 - phCo2));
  const vm = (2.45 * 2 ** 0.8) / 0.1 ** 0.2;
  expectApprox(run95({ ph: 3.8 }).rate_mm_per_year, 1 / (1 / vr + 1 / vm));
});

test("1995 reaction rate matches the paper's rounded Eq 11", () => {
  for (const [t, p, ph] of [
    [20, 0.5, 4.0],
    [40, 2.5, 3.9],
    [60, 6.0, 5.5],
  ] as const) {
    const vr = c(run95({ temperature_c: t, pressure_bar: p, ph }), "reaction_rate_mm_per_year");
    const eq11 = 6.23 - 1119 / (t + 273.15) + 0.0013 * t + 0.41 * Math.log10(p) - 0.34 * ph;
    expectApprox(Math.log10(vr), eq11, 0, 0.002);
  }
});

test("1995 default pH is the CO2 water pH", () => {
  const phCo2 = c(run95(), "co2_ph");
  expectApprox(run95({ ph: phCo2 }).rate_mm_per_year, run95().rate_mm_per_year);
});

test("1995 composition factors", () => {
  const st52 = run95({ ph: 4.0 });
  const normalised = run95({ ph: 4.0, steel: "normalised", carbon_percent: 0.18, chromium_percent: 0.08 });
  expectApprox(c(normalised, "carbon_factor"), 1 + 4.5 * 0.18); // Eq 18
  expectApprox(c(normalised, "chromium_factor"), 1 / (1 + 2.3 * 0.08)); // Eq 17
  // Both fits describe St-52, so they should roughly agree (not exactly: separate fits)
  expectApprox(normalised.rate_mm_per_year, st52.rate_mm_per_year, 0.25);
  const qt = run95({ ph: 4.0, steel: "quenched_tempered", chromium_percent: 1.0 });
  expect(c(qt, "carbon_factor")).toBe(1);
  expectApprox(c(qt, "chromium_factor"), 1 / 2.4); // Eq 19
  const vr = 10 ** (5.07 - 1119 / 298.15 - 0.34 * (4.0 - (3.82 + 0.00384 * 25))); // Eq 21
  const vm = (2.7 * 2 ** 0.8) / 0.1 ** 0.2; // Eq 22
  expectApprox(qt.rate_mm_per_year, 1 / (1 / vr + 1 / vm) / 2.4);
});

test("1995 composition inputs are required, or ignored with a warning", () => {
  expect(Object.keys(inputErrorOf(() => run95({ steel: "normalised" })).errors).sort()).toEqual([
    "carbon_percent",
    "chromium_percent",
  ]);
  inputErrorOf(() => run95({ steel: "unknown" }));
  expect(run95({ carbon_percent: 0.2 }).warnings).toContain("Carbon content is ignored for St-52 steel");
  expect(run95({ steel: "quenched_tempered", chromium_percent: 1, carbon_percent: 0.2 }).warnings).toContain(
    "Carbon content is ignored for quenched and tempered steel",
  );
});

test("1995 warns outside the fitted range", () => {
  expect(run95({ pressure_bar: 10 }).warnings.length).toBeGreaterThan(0);
  expect(run95({ velocity_m_s: 0.5 }).warnings.length).toBeGreaterThan(0);
  expect(run95({ temperature_c: 90, velocity_m_s: 5 }).warnings).toEqual([
    "Temperature of 90 °C is outside the recommended range of 20 to 80 °C",
  ]);
  expect(run95({ temperature_c: 40, velocity_m_s: 5 }).warnings).toEqual([]);
});

test.each(["dewaard-1991", "dewaard-1995"])("%s trends", (model) => {
  const rate = (changes: Inputs = {}) =>
    predict(model, { ...BASE, ...(model === "dewaard-1995" ? FLOW : {}), ph: 4.0, ...changes })
      .rate_mm_per_year;
  expect(rate({ ph: 3.5 })).toBeGreaterThan(rate({ ph: 5.0 }));
  expect(rate({ temperature_c: 50 })).toBeGreaterThan(rate());
  expect(rate({ pressure_bar: 10.0 })).toBeGreaterThan(rate());
});

test("1995 flow raises the rate, and stagnant flow is rejected", () => {
  expect(run95({ velocity_m_s: 5.0 }).rate_mm_per_year).toBeGreaterThan(run95().rate_mm_per_year);
  expect(Object.keys(inputErrorOf(() => run95({ velocity_m_s: 0 })).errors)).toEqual(["velocity_m_s"]);
});

test("1995 scale factor is Eq 13", () => {
  const hot = run95({ temperature_c: 100, pressure_bar: 5 });
  expectApprox(c(hot, "scale_factor"), 10 ** (2400 / 373.15 - 0.44 * Math.log10(5) - 6.7));
  expect(c(run95({ temperature_c: 40 }), "scale_factor")).toBe(1);
});

test("an out-of-range temperature warns", () => {
  expect(run91({ temperature_c: 145 }).warnings.length).toBeGreaterThan(0);
  expect(run91().warnings).toEqual([]);
});

/** FREECORP 2.0 checks that do not depend on the manual's figures. */

import { expect, test } from "vitest";
import {
  co2Solubility,
  co2WaterPh,
  h2sDissociation,
  waterPh,
} from "../src/models/freecorp.ts";
import { compare, NoPolarizationError, polarization, predict, type Inputs } from "../src/index.ts";
import { expectApprox, inputErrorOf } from "./helpers.ts";

const ARGS = {
  temperature_c: 40,
  pressure_bar: 5,
  co2_mol_percent: 50,
  velocity_m_s: 2,
  diameter_m: 0.1,
  ph: 4.5,
};

const run = (changes: Inputs = {}) => predict("freecorp", { ...ARGS, ...changes });
const c = (result: ReturnType<typeof predict>, name: string) => result.components[name] as number;
const sum = (values: readonly number[]) => values.reduce((total, v) => total + v, 0);

test("CO2-saturated water at 25 °C and 1 bar has pH 3.9", () => {
  // Textbook value for water under 1 bar CO2 is about 3.9.
  expectApprox(co2WaterPh(25, 1, 1), 3.92, 0, 0.02);
});

test("pH defaults to the water chemistry", () => {
  expectApprox(c(run({ ph: null }), "ph"), co2WaterPh(40, 5, 2.5));
});

test("currents balance at the corrosion potential", () => {
  const result = run();
  const cathodic = sum(["h", "h2co3", "h2o"].map((r) => c(result, `${r}_reduction_a_m2`)));
  expectApprox(c(result, "corrosion_current_a_m2"), cathodic, 1e-9);
  expect(c(result, "h_reduction_a_m2")).toBeLessThan(c(result, "h_limiting_current_a_m2"));
  expect(c(result, "h2co3_reduction_a_m2")).toBeLessThan(c(result, "h2co3_limiting_current_a_m2"));
});

test("the rate is Faraday's law on the corrosion current", () => {
  // Fe: 55.845 g/mol, 2 electrons, 7.87 g/cm3, 365-day year.
  const perAmp = (55.845e-3 / (2 * 96485 * 7870)) * 365 * 24 * 3600 * 1000;
  expectApprox(perAmp, 1.1597, 0, 1e-4);
  const result = run();
  expectApprox(result.rate_mm_per_year, c(result, "corrosion_current_a_m2") * perAmp);
});

test("dissolved CO2 uses the partial pressure and falls with salt", () => {
  const fresh = c(run(), "dissolved_co2_mol_l");
  expectApprox(fresh, co2Solubility(40) * 2.5);
  expectApprox(c(run({ ionic_strength_molar: 1.0 }), "dissolved_co2_mol_l"), fresh * 10 ** -0.075);
});

test("flow raises the rate, and geometry matters", () => {
  expect(run({ velocity_m_s: 10 }).rate_mm_per_year).toBeGreaterThan(run({ velocity_m_s: 0.5 }).rate_mm_per_year);
  expect(run({ geometry: "rotating_cylinder" }).rate_mm_per_year).not.toBeCloseTo(run().rate_mm_per_year, 6);
});

test("the flow factor tends to 1 for thick boundary layers", () => {
  // coth(x) -> 1 when the mass transfer layer is much thicker than the reaction layer.
  expectApprox(c(run({ velocity_m_s: 0.01 }), "flow_factor"), 1.0, 0, 1e-6);
  expect(c(run({ velocity_m_s: 50 }), "flow_factor")).toBeGreaterThan(1.0);
});

test("laminar pipe flow warns", () => {
  expect(run({ velocity_m_s: 0.01, diameter_m: 0.01 }).warnings.some((w) => w.includes("turbulent"))).toBe(true);
  expect(run().warnings).toEqual([]);
});

test("an unknown geometry is rejected", () => {
  expect(inputErrorOf(() => run({ geometry: "disc" })).errors).toHaveProperty("geometry");
});

test("on bare steel the rate rises with temperature and CO2", () => {
  expect(run({ temperature_c: 60 }).rate_mm_per_year).toBeGreaterThan(run().rate_mm_per_year);
  expect(run({ co2_mol_percent: 100 }).rate_mm_per_year).toBeGreaterThan(run().rate_mm_per_year);
  expect(Number.isFinite(run({ temperature_c: 150, pressure_bar: 1000 }).rate_mm_per_year)).toBe(true);
});

test("compare includes FREECORP", () => {
  expect(compare(ARGS).results).toHaveProperty("freecorp");
});

test("polarization curves meet at the corrosion point", () => {
  const result = run();
  const curves = polarization("freecorp", ARGS);
  expectApprox(curves.corrosion_potential_v, c(result, "corrosion_potential_v_she"));
  expectApprox(curves.corrosion_current_a_m2, c(result, "corrosion_current_a_m2"));
  expect(Object.keys(curves.cathodic)).toEqual(["h_reduction_a_m2", "h2co3_reduction_a_m2", "h2o_reduction_a_m2"]);
  expect(Object.keys(curves.anodic)).toEqual(["iron_dissolution_a_m2"]);
  // The default sweep runs through the corrosion potential, cathodic below and anodic above.
  const e = curves.potentials_v;
  expect(e[0]).toBeLessThan(curves.corrosion_potential_v);
  expect(e.at(-1)).toBeGreaterThan(curves.corrosion_potential_v);
  expect(curves.net_a_m2[0]).toBeLessThan(0);
  expect(curves.net_a_m2.at(-1)).toBeGreaterThan(0);
  expect([...e]).toEqual([...e].sort((a, b) => a - b));
});

test("polarization at chosen potentials matches the rate calculation", () => {
  const result = run();
  const curves = polarization("freecorp", ARGS, [c(result, "corrosion_potential_v_she"), -0.9]);
  expectApprox(curves.cathodic.h_reduction_a_m2?.[0] as number, c(result, "h_reduction_a_m2"));
  expectApprox(curves.net_a_m2[0] as number, 0, 0, 1e-9);
  // Far below the corrosion potential H+ is at its limiting current.
  expectApprox(curves.cathodic.h_reduction_a_m2?.[1] as number, c(result, "h_limiting_current_a_m2"), 1e-3);
});

test("polarization validates inputs and potentials, and keeps warnings", () => {
  expect(inputErrorOf(() => polarization("freecorp", { ...ARGS, pressure_bar: -1 })).errors).toHaveProperty(
    "pressure_bar",
  );
  expect(inputErrorOf(() => polarization("freecorp", ARGS, [Number.NaN])).errors).toHaveProperty("potentials");
  inputErrorOf(() => polarization("freecorp", ARGS, []));
  const slow = polarization("freecorp", { ...ARGS, velocity_m_s: 0.0005, diameter_m: 0.01 });
  expect(slow.warnings.some((w) => w.startsWith("Liquid velocity of 0.0005 m/s"))).toBe(true);
  expect(slow.warnings.some((w) => w.includes("turbulent"))).toBe(true);
});

test("models without electrode kinetics have no polarization curves", () => {
  expect(() => polarization("dewaard-1991", { temperature_c: 60, pressure_bar: 1, co2_mol_percent: 100 })).toThrow(
    NoPolarizationError,
  );
});

test("polarization results are JSON-ready", () => {
  const data = polarization("freecorp", ARGS, [-0.6, -0.5]);
  expect(JSON.parse(JSON.stringify(data))).toEqual(data);
  expect(data.reference_electrode).toBe("SHE");
  expect(data.net_a_m2.length).toBe(2);
});

// H2S (manual sections 2.2, 3.3 and 3.4).

test("H2S's first dissociation constant is pKa 7 at 25 °C", () => {
  expectApprox(-Math.log10(h2sDissociation(25)), 6.98, 0, 0.05);
});

test("H2S-saturated water at 25 °C and 1 bar has pH 4.0", () => {
  expectApprox(waterPh(25, 1, 0, 1), 4.0, 0, 0.05);
  expectApprox(waterPh(25, 1, 1, 0), co2WaterPh(25, 1, 1));
});

test("no H2S leaves the CO2 result unchanged", () => {
  expect(run({ h2s_mol_percent: 0 })).toEqual(run());
  expect(Object.keys(run().components).some((n) => n.includes("h2s") || n.includes("bisulfide"))).toBe(false);
});

test("H2S adds its reaction, and the currents still balance", () => {
  const result = run({ h2s_mol_percent: 1 });
  const cathodic = sum(["h", "h2co3", "h2s", "h2o"].map((r) => c(result, `${r}_reduction_a_m2`)));
  expectApprox(c(result, "corrosion_current_a_m2"), cathodic, 1e-9);
  expectApprox(c(result, "h2s_partial_pressure_bar"), 0.05);
  expect(c(result, "bisulfide_coverage")).toBeGreaterThan(0);
  expect(c(result, "bisulfide_coverage")).toBeLessThan(1);
  expect(c(result, "h2s_reduction_a_m2")).toBeLessThan(c(result, "h2s_limiting_current_a_m2"));
  expect(result.warnings.some((w) => w.includes("Iron sulfide"))).toBe(true);
});

test("a trace of H2S slows CO2 corrosion", () => {
  // The manual's Figure 33: 0.05 mbar of H2S cuts the CO2 rate by more than half.
  const clean = run({ ph: 5, h2s_mol_percent: 0 }).rate_mm_per_year;
  expect(run({ ph: 5, h2s_mol_percent: 0.001 }).rate_mm_per_year).toBeLessThan(clean / 2);
});

test("more H2S corrodes faster once present", () => {
  const rates = [0.01, 0.1, 1, 10].map((x) => run({ h2s_mol_percent: x }).rate_mm_per_year);
  expect(rates).toEqual([...rates].sort((a, b) => a - b));
});

test("H2S without CO2, and inert gas, both work", () => {
  const sour = run({ co2_mol_percent: 0, h2s_mol_percent: 10, ph: null });
  expect(c(sour, "h2co3_reduction_a_m2")).toBe(0);
  expectApprox(c(sour, "ph"), waterPh(40, 5, 0, 0.5));
  expect(run({ co2_mol_percent: 0, ph: 4 }).rate_mm_per_year).toBeGreaterThan(0);
});

test("CO2 and H2S together cannot exceed 100%", () => {
  expect(Object.keys(inputErrorOf(() => run({ co2_mol_percent: 60, h2s_mol_percent: 50 })).errors)).toEqual([
    "h2s_mol_percent",
  ]);
});

test("polarization includes H2S reduction only with H2S", () => {
  expect(Object.keys(polarization("freecorp", { ...ARGS, h2s_mol_percent: 1 }).cathodic)).toEqual([
    "h_reduction_a_m2",
    "h2co3_reduction_a_m2",
    "h2s_reduction_a_m2",
    "h2o_reduction_a_m2",
  ]);
  expect(polarization("freecorp", ARGS).cathodic).not.toHaveProperty("h2s_reduction_a_m2");
});

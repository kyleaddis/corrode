/** NORSOK M-506 checks that do not depend on NeqSim's numbers. */

import { expect, test } from "vitest";
import { KNOTS, phFactor } from "../src/models/norsok.ts";
import { compare, predict, type Inputs } from "../src/index.ts";
import { expectApprox, inputErrorOf } from "./helpers.ts";

const ARGS = { ph: 4.0, wall_shear_stress_pa: 5.0, co2_fugacity_bar: 0.4 };
const rate = (changes: Inputs = {}) => predict("norsok-m506", { ...ARGS, ...changes });

function hand(kt: number, exponent: number, shearApplies: boolean, ph: number, f = 0.4, shear = 5.0) {
  const shearFactor = shearApplies ? (shear / 19) ** (0.146 + 0.0324 * Math.log10(f)) : 1.0;
  return kt * f ** exponent * shearFactor * ph;
}

test("low-temperature rows use exponent 0.36, and no shear at 5 °C", () => {
  const lowPh = 2.0676 - 0.2309 * 4.0;
  const five = hand(0.42, 0.36, false, lowPh);
  const fifteen = hand(1.59, 0.36, true, lowPh);
  const twenty = hand(4.762, 0.62, true, lowPh);
  expectApprox(rate({ temperature_c: 5 }).rate_mm_per_year, five);
  expectApprox(rate({ temperature_c: 5, wall_shear_stress_pa: 150 }).rate_mm_per_year, five);
  expectApprox(rate({ temperature_c: 10 }).rate_mm_per_year, (five + fifteen) / 2);
  expectApprox(rate({ temperature_c: 17.5 }).rate_mm_per_year, (fifteen + twenty) / 2);
});

test("the rate interpolates between table rows", () => {
  const at60 = rate({ temperature_c: 60 }).rate_mm_per_year;
  const at80 = rate({ temperature_c: 80 }).rate_mm_per_year;
  const mid = rate({ temperature_c: 65 });
  expectApprox(mid.rate_mm_per_year, at60 + 0.25 * (at80 - at60));
  expect(mid.components.lower_table_temperature_c).toBe(60);
  expect(mid.components.upper_table_temperature_c).toBe(80);
});

test.each(KNOTS.map((k) => [`${k.temperatureC} °C`, k] as const))(
  "pH functions are continuous at %s",
  (_, knot) => {
    // A wrong coefficient shows up as a jump: the 1.061 typo at 5 °C gives 0.046.
    for (const [bound] of knot.phPieces.slice(0, -1)) {
      const b = bound as number;
      expect(Math.abs(phFactor(knot, b) - phFactor(knot, b - 1e-9))).toBeLessThan(0.005);
    }
  },
);

test.each(KNOTS.map((k) => [`${k.temperatureC} °C`, k] as const))(
  "the pH factor falls as pH rises at %s",
  (_, knot) => {
    const factors = Array.from({ length: 61 }, (__, i) => phFactor(knot, 3.5 + 0.05 * i));
    factors.slice(1).forEach((b, i) => expect(b).toBeLessThanOrEqual((factors[i] as number) + 0.005));
  },
);

test("fugacity comes from pressure, or is given", () => {
  const computed = rate({ co2_fugacity_bar: null, pressure_bar: 40, co2_mol_percent: 1, temperature_c: 60 });
  const given = rate({ co2_fugacity_bar: computed.components.co2_fugacity_bar, temperature_c: 60 });
  expectApprox(computed.rate_mm_per_year, given.rate_mm_per_year);
  const error = inputErrorOf(() => rate({ co2_fugacity_bar: null, pressure_bar: 40, temperature_c: 60 }));
  expect(Object.keys(error.errors)).toEqual(["co2_mol_percent"]);
});

test.each([
  { temperature_c: 4 },
  { temperature_c: 151 },
  { ph: 3.4 },
  { ph: 6.6 },
  { wall_shear_stress_pa: 0 },
])("outside the tables is rejected: %o", (changes) => {
  inputErrorOf(() => rate({ temperature_c: 60, ...changes }));
});

test("outside the standard's range warns", () => {
  expect(rate({ temperature_c: 60, co2_fugacity_bar: 20 }).warnings).toEqual([
    "CO2 fugacity of 20 bar is outside the standard's range of 0.1 to 10 bar",
  ]);
  expect(rate({ temperature_c: 60, wall_shear_stress_pa: 200 }).warnings.length).toBeGreaterThan(0);
  expect(rate({ temperature_c: 60 }).warnings).toEqual([]);
});

test("compare runs NORSOK only with its inputs", () => {
  const base = { temperature_c: 60, pressure_bar: 10, co2_mol_percent: 5, ph: 5.0 };
  expect(compare(base).skipped).toHaveProperty("norsok-m506");
  expect(compare({ ...base, wall_shear_stress_pa: 10 }).results).toHaveProperty("norsok-m506");
});

test("a given fugacity warns that the pressure inputs were not used", () => {
  expect(rate({ temperature_c: 60, pressure_bar: 10, co2_mol_percent: 5 }).warnings).toContain(
    "CO2 fugacity was given, so total pressure and CO2 content were ignored",
  );
  expect(rate({ temperature_c: 60, pressure_bar: 10 }).warnings).toContain(
    "CO2 fugacity was given, so total pressure was ignored",
  );
});

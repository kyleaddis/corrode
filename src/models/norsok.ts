/**
 * NORSOK M-506 CO2 corrosion rate model (Rev. 2, June 2005).
 *
 * Section 5.2, Eqs 1-3 and Tables 1-2. The standard was not available to us.
 * The coefficients are as implemented in Equinor's NeqSim (NorsokM506Rev2,
 * Apache-2.0), which agrees with three other open implementations. Every
 * pH-function breakpoint joins up to within 0.005, which is checked in the tests.
 */

import { InputError, numberInput, type Model, type Rate, type Values } from "../core.ts";
import { formatG } from "../format.ts";
import { co2Fugacity, MAX_PRESSURE_BAR } from "../thermo.ts";

type PhFunction = (ph: number) => number;

/** c0 + c1 pH + c2 pH² + ..., summed in the same order as pycorr. */
function poly(...coefficients: number[]): PhFunction {
  return (ph) => coefficients.reduce((total, c, n) => total + c * ph ** n, 0);
}

function exp(a: number, b: number): PhFunction {
  return (ph) => a * Math.exp(b * ph);
}

/** One row of Table 1 with its pH function from Table 2. */
export interface Knot {
  readonly temperatureC: number;
  readonly kt: number;
  readonly fugacityExponent: number;
  readonly shearApplies: boolean;
  /**
   * [upper pH bound, function]; the last bound is null. A pH equal to a bound
   * uses the next piece.
   */
  readonly phPieces: readonly (readonly [number | null, PhFunction])[];
}

export function phFactor(knot: Knot, ph: number): number {
  for (const [bound, fn] of knot.phPieces) {
    if (bound === null || ph < bound) return fn(ph);
  }
  throw new Error("unreachable: the last piece is unbounded");
}

const LOW = poly(2.0676, -0.2309); // 5-40 °C below pH 4.6

function knot(
  temperatureC: number,
  kt: number,
  fugacityExponent: number,
  shearApplies: boolean,
  phPieces: readonly (readonly [number | null, PhFunction])[],
): Knot {
  return { temperatureC, kt, fugacityExponent, shearApplies, phPieces };
}

export const KNOTS: readonly Knot[] = [
  knot(5, 0.42, 0.36, false, [
    [4.6, LOW],
    [null, poly(4.342, -1.051, 0.0708)],
  ]),
  knot(15, 1.59, 0.36, true, [
    [4.6, LOW],
    [null, poly(4.986, -1.191, 0.0708)],
  ]),
  knot(20, 4.762, 0.62, true, [
    [4.6, LOW],
    [null, poly(5.1885, -1.2353, 0.0708)],
  ]),
  knot(40, 8.927, 0.62, true, [
    [4.6, LOW],
    [null, poly(5.1885, -1.2353, 0.0708)],
  ]),
  knot(60, 10.695, 0.62, true, [
    [4.6, poly(1.836, -0.1818)],
    [null, poly(15.444, -6.1291, 0.8204, -0.0371)],
  ]),
  knot(80, 9.949, 0.62, true, [
    [4.6, poly(2.6727, -0.3636)],
    [null, exp(331.68, -1.2618)],
  ]),
  knot(90, 6.25, 0.62, true, [
    [4.57, poly(3.1355, -0.4673)],
    [5.62, exp(21254, -2.1811)],
    [null, poly(0.4014, -0.0538)],
  ]),
  knot(120, 7.77, 0.62, true, [
    [4.3, poly(1.5375, -0.125)],
    [5.0, poly(5.9757, -1.157)],
    [null, poly(0.546125, -0.071225)],
  ]),
  knot(150, 5.203, 0.62, true, [
    [3.8, poly(1.0)],
    [5.0, poly(17.634, -7.0945, 0.715)],
    [null, poly(0.037)],
  ]),
];

export const norsokM506: Model = {
  id: "norsok-m506",
  name: "NORSOK M-506 (Rev. 2, 2005)",
  description:
    "An empirical CO2 corrosion rate for water-wet carbon steel, fitted to IFE flow-loop " +
    "data. It depends on temperature, CO2 fugacity, in-situ pH and wall shear stress. " +
    "Not valid above 0.5 bar of H2S, or when pCO2/pH2S is below 20.",
  reference: "NORSOK M-506 Rev. 2 (2005); coefficients as implemented in NeqSim (Equinor, Apache-2.0)",
  inputs: [
    numberInput("temperature_c", "Temperature", "°C", { minimum: 5, maximum: 150 }),
    numberInput("ph", "In-situ pH", "", { minimum: 3.5, maximum: 6.5 }),
    numberInput("wall_shear_stress_pa", "Wall shear stress", "Pa", { above: 0, recommended: [1, 150] }),
    numberInput("pressure_bar", "Total pressure", "bar", { default: null, above: 0, maximum: MAX_PRESSURE_BAR }),
    numberInput("co2_mol_percent", "CO2 in gas", "mol%", { default: null, above: 0, maximum: 100 }),
    numberInput(
      "co2_fugacity_bar",
      "CO2 fugacity (if given, used instead of total pressure and CO2 content)",
      "bar",
      { default: null, above: 0, maximum: MAX_PRESSURE_BAR },
    ),
  ],

  calculate(values: Values): Rate {
    const temperatureC = values.temperature_c as number;
    const ph = values.ph as number;
    const pressure = values.pressure_bar as number | null;
    const co2Percent = values.co2_mol_percent as number | null;
    let fugacity = values.co2_fugacity_bar as number | null;
    const warnings: string[] = [];
    if (fugacity !== null) {
      const ignored = [
        ["total pressure", pressure],
        ["CO2 content", co2Percent],
      ]
        .filter(([, value]) => value !== null)
        .map(([label]) => label);
      if (ignored.length > 0) {
        warnings.push(
          `CO2 fugacity was given, so ${ignored.join(" and ")} ` +
            `${ignored.length > 1 ? "were" : "was"} ignored`,
        );
      }
    }
    if (fugacity === null) {
      if (pressure === null || co2Percent === null) {
        const missing: Record<string, string> = {};
        if (pressure === null) missing.pressure_bar = "required unless CO2 fugacity is given";
        if (co2Percent === null) missing.co2_mol_percent = "required unless CO2 fugacity is given";
        throw new InputError(missing);
      }
      fugacity = co2Fugacity(temperatureC, pressure, co2Percent);
    }
    if (!(0.1 <= fugacity && fugacity <= 10)) {
      warnings.push(
        `CO2 fugacity of ${formatG(fugacity, 3)} bar is outside the standard's range of 0.1 to 10 bar`,
      );
    }
    // Eq 1 shear term; not used at 5 °C (Eq 3).
    const shear =
      ((values.wall_shear_stress_pa as number) / 19) ** (0.146 + 0.0324 * Math.log10(fugacity));
    const upper = KNOTS.findIndex((k) => k.temperatureC >= temperatureC);
    const lower =
      (KNOTS[upper] as Knot).temperatureC > temperatureC ? Math.max(upper - 1, 0) : upper;
    const f = fugacity;
    const knotRate = (k: Knot): number =>
      k.kt * f ** k.fugacityExponent * (k.shearApplies ? shear : 1.0) * phFactor(k, ph);
    const low = KNOTS[lower] as Knot;
    const high = KNOTS[upper] as Knot;
    // Between rows of Table 1, interpolate the complete rates linearly.
    const span = high.temperatureC - low.temperatureC;
    const weight = span === 0 ? 0.0 : (temperatureC - low.temperatureC) / span;
    const rate = knotRate(low) + weight * (knotRate(high) - knotRate(low));
    return {
      mmPerYear: rate,
      components: {
        co2_fugacity_bar: fugacity,
        shear_factor: shear,
        lower_table_temperature_c: low.temperatureC,
        upper_table_temperature_c: high.temperatureC,
        ph_factor_lower: phFactor(low, ph),
        ph_factor_upper: phFactor(high, ph),
      },
      warnings,
    };
  },
};

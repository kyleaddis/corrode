/**
 * De Waard CO2 corrosion models for carbon steel.
 *
 * Equation numbers refer to the papers named in each model's `reference`.
 */

import {
  booleanInput,
  choiceInput,
  InputError,
  numberInput,
  type InputSpec,
  type Model,
  type Rate,
  type Values,
} from "../core.ts";
import { co2Fugacity, MAX_PRESSURE_BAR } from "../thermo.ts";
import { celsiusToKelvin } from "../units.ts";

const DWLM_1991 = "de Waard, Lotz & Milliams, Corrosion 47(12), 1991, p. 976";
const DLD_1995 = "de Waard, Lotz & Dugstad, CORROSION/95, paper 128";

/** 1991 Eq 4 (exponent 0.6, fugacity); 1995 Eq 13 (0.44, partial pressure). At most 1. */
function scaleFactor(temperatureK: number, co2Bar: number, exponent = 0.6): number {
  const logFactor = 2400 / temperatureK - exponent * Math.log10(co2Bar) - 6.7;
  return 10 ** Math.min(0.0, logFactor);
}

/**
 * 1991 Eq 5: where the scale factor reaches 1 and the rate peaks. Null when it
 * does not exist, which happens below about 1e-11 bar of CO2.
 */
function scalingTemperatureC(fugacity: number): number | null {
  const denominator = 6.7 + 0.6 * Math.log10(fugacity);
  return denominator > 0 ? 2400 / denominator - 273.15 : null;
}

/** Conditions common to the De Waard models. */
const CO2_INPUTS: readonly InputSpec[] = [
  numberInput("temperature_c", "Temperature", "°C", { above: 0, maximum: 150, recommended: [0, 140] }),
  numberInput("pressure_bar", "Total pressure", "bar", {
    above: 0,
    maximum: MAX_PRESSURE_BAR,
    recommended: [0, 250],
  }),
  numberInput("co2_mol_percent", "CO2 in gas", "mol%", { above: 0, maximum: 100 }),
];

const num = (values: Values, name: string): number => values[name] as number;
const optionalNum = (values: Values, name: string): number | null => values[name] as number | null;

export const deWaard1991: Model = {
  id: "dewaard-1991",
  name: "De Waard-Lotz-Milliams (1991)",
  description:
    "A worst-case CO2 corrosion rate for carbon steel in water saturated with corrosion " +
    "products, corrected for fugacity, protective scale and pH. It does not account for flow.",
  reference: DWLM_1991,
  inputs: [
    ...CO2_INPUTS,
    numberInput(
      "ph",
      "pH (leave blank to assume water saturated with FeCO3/Fe3O4, so no correction)",
      "",
      { default: null, minimum: 0, maximum: 14 },
    ),
    booleanInput(
      "apply_scale",
      "Apply the protective scale factor (the paper advises against it for formation " +
        "water, or for gas velocities above 20 m/s)",
      true,
    ),
  ],

  calculate(values: Values): Rate {
    const tC = num(values, "temperature_c");
    const tK = celsiusToKelvin(tC);
    const fugacity = co2Fugacity(tC, num(values, "pressure_bar"), num(values, "co2_mol_percent"));
    const base = 10 ** (5.8 - 1710 / tK + 0.67 * Math.log10(fugacity)); // Eq 1a
    const scale = values.apply_scale ? scaleFactor(tK, fugacity) : 1.0;
    const co2Ph = 3.71 + 0.00417 * tC - 0.5 * Math.log10(fugacity); // Eq 7
    const saturationPh = Math.min(
      // Eq 8: Fe3O4, FeCO3
      1.36 + 1307 / tK - 0.17 * Math.log10(fugacity),
      5.4 - 0.66 * Math.log10(fugacity),
    );
    const ph = optionalNum(values, "ph");
    const warnings: string[] = [];
    let phFactor: number;
    if (ph === null) {
      phFactor = 1.0;
    } else if (scale < 1) {
      phFactor = 1.0; // p. 984: FpH is set to 1 when Fscale < 1
      warnings.push("The pH correction is not applied under protective scale");
    } else if (ph < saturationPh) {
      phFactor = 10 ** (0.32 * (saturationPh - ph)); // Eq 9
    } else {
      phFactor = 10 ** (-0.13 * (ph - saturationPh) ** 1.6); // Eq 10
      warnings.push(
        "The pH is above FeCO3/Fe3O4 saturation. The paper calls this correction " +
          "doubtful, as it was derived for very low CO2 pressures",
      );
    }
    const components: Record<string, number> = {
      co2_fugacity_bar: fugacity,
      base_rate_mm_per_year: base,
      scale_factor: scale,
      co2_ph: co2Ph,
      saturation_ph: saturationPh,
      ph_factor: phFactor,
    };
    const scalingTemperature = scalingTemperatureC(fugacity);
    if (scalingTemperature === null) {
      warnings.push("CO2 fugacity is too low to give a scaling temperature");
    } else {
      components.scaling_temperature_c = scalingTemperature;
    }
    return { mmPerYear: base * scale * phFactor, components, warnings };
  },
};

/** Steel groups in the 1995 paper. */
interface Steel {
  readonly name: string;
  readonly reactionConstant: number;
  readonly transferConstant: number;
  /** Slopes of Fc per %C and Fcr per %Cr, or null for St-52 itself. */
  readonly composition: { readonly perCarbon: number; readonly perChromium: number } | null;
}

const STEELS_1995: Readonly<Record<string, Steel>> = {
  // Eq 10: fitted to St-52 itself (0.18% C, 0.08% Cr)
  st52: { name: "St-52", reactionConstant: 4.93, transferConstant: 2.45, composition: null },
  // Eqs 15-18, baseline for 0% C and 0% Cr
  normalised: {
    name: "normalised",
    reactionConstant: 4.84,
    transferConstant: 2.8,
    composition: { perCarbon: 4.5, perChromium: 2.3 },
  },
  // Eqs 19-22
  quenched_tempered: {
    name: "quenched and tempered",
    reactionConstant: 5.07,
    transferConstant: 2.7,
    composition: { perCarbon: 0.0, perChromium: 1.4 },
  },
};

export const deWaard1995: Model = {
  id: "dewaard-1995",
  name: "De Waard-Lotz-Dugstad (1995)",
  description:
    "CO2 corrosion of carbon steel without protective films, where the rate is limited by " +
    "both reaction kinetics and mass transfer (flow). Fitted to IFE flow-loop data, with a " +
    "standard deviation of 25%.",
  reference: DLD_1995,
  inputs: [
    // Recommended ranges are those of the fitted data (pp. 2-4).
    numberInput("temperature_c", "Temperature", "°C", { above: 0, maximum: 150, recommended: [20, 80] }),
    numberInput("pressure_bar", "Total pressure", "bar", { above: 0, maximum: MAX_PRESSURE_BAR }),
    numberInput("co2_mol_percent", "CO2 in gas", "mol%", { above: 0, maximum: 100 }),
    // Hard limit: far above anything the paper covers (Figure 6 is plotted to 20 m/s).
    numberInput("velocity_m_s", "Liquid velocity", "m/s", { above: 0, maximum: 100, recommended: [3.1, 13] }),
    numberInput("diameter_m", "Hydraulic diameter", "m", { above: 0 }),
    numberInput("ph", "pH (leave blank to use pure water with dissolved CO2)", "", {
      default: null,
      minimum: 0,
      maximum: 14,
    }),
    choiceInput(
      "steel",
      "Steel type (St-52 uses the paper's fit; the others are corrected for composition)",
      Object.keys(STEELS_1995),
      "st52",
    ),
    numberInput("carbon_percent", "Carbon content (only used for normalised steel)", "wt%", {
      default: null,
      minimum: 0,
      maximum: 2,
    }),
    numberInput("chromium_percent", "Chromium content", "wt%", { default: null, minimum: 0, maximum: 13 }),
    booleanInput("apply_scale", "Apply the protective scale factor", true),
  ],

  calculate(values: Values): Rate {
    const tC = num(values, "temperature_c");
    const tK = celsiusToKelvin(tC);
    // The paper uses CO2 partial pressure throughout, not fugacity.
    const pCo2 = (num(values, "pressure_bar") * num(values, "co2_mol_percent")) / 100;
    const steelId = values.steel as string;
    const steel = STEELS_1995[steelId] as Steel;
    const carbon = optionalNum(values, "carbon_percent");
    const chromium = optionalNum(values, "chromium_percent");
    const warnings: string[] = [];
    const composition = steel.composition;
    const unused: [string, number | null][] =
      composition === null
        ? [
            ["Carbon", carbon],
            ["Chromium", chromium],
          ]
        : composition.perCarbon
          ? []
          : [["Carbon", carbon]];
    for (const [element, value] of unused) {
      if (value !== null) warnings.push(`${element} content is ignored for ${steel.name} steel`);
    }
    let carbonFactor = 1.0;
    let chromiumFactor = 1.0;
    if (composition !== null) {
      const missing: string[] = [];
      if (chromium === null) missing.push("chromium_percent");
      if (composition.perCarbon && carbon === null) missing.push("carbon_percent");
      if (missing.length > 0) {
        throw new InputError(
          Object.fromEntries(missing.map((name) => [name, `required for steel=${steelId}`])),
        );
      }
      carbonFactor = 1 + composition.perCarbon * (carbon ?? 0.0); // Eq 18
      chromiumFactor = 1 / (1 + composition.perChromium * (chromium as number)); // Eqs 17, 19
    }
    const co2Ph = 3.82 + 0.00384 * tC - 0.5 * Math.log10(pCo2); // Eq 8
    const ph = optionalNum(values, "ph") ?? co2Ph;
    const reaction =
      carbonFactor *
      10 ** (steel.reactionConstant - 1119 / tK + 0.58 * Math.log10(pCo2) - 0.34 * (ph - co2Ph)); // Eqs 10a, 15, 21
    const transfer =
      ((steel.transferConstant * num(values, "velocity_m_s") ** 0.8) / num(values, "diameter_m") ** 0.2) * pCo2;
    const scale = values.apply_scale ? scaleFactor(tK, pCo2, 0.44) : 1.0;
    const rate = (reaction * transfer) / (reaction + transfer); // Eq 2: 1/V = 1/Vr + 1/Vm
    if (pCo2 > 6.5) {
      warnings.push(
        "CO2 partial pressures above 6.5 bar were left out of the fit, and the paper " +
          "reports that the model over-predicts there",
      );
    }
    return {
      mmPerYear: rate * chromiumFactor * scale,
      components: {
        co2_partial_pressure_bar: pCo2,
        co2_ph: co2Ph,
        reaction_rate_mm_per_year: reaction,
        mass_transfer_rate_mm_per_year: transfer,
        carbon_factor: carbonFactor,
        chromium_factor: chromiumFactor,
        scale_factor: scale,
      },
      warnings,
    };
  },
};

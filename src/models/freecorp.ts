/**
 * FREECORP 2.0 steady-state electrochemical model for aqueous CO2 and H2S
 * (Ohio University ICMT).
 *
 * Written from the published equations, not from FREECORP's code (which is
 * GPL-licensed; none of it is used here, so this module is Apache-2.0 like the
 * rest of corrode). FREECORP is a trademark of Ohio University; corrode is not
 * affiliated with or endorsed by Ohio University or its ICMT. Sources:
 *
 * - Nesic, Zheng, Jing, Navabzadeh Esmaeely & Ma, "FREECORP 2.0: Theoretical
 *   Background and Verification", ICMT, Ohio University, 2018: Eqs 11-16 (water
 *   chemistry), 34-46 (H+ and H2O reduction, mass transfer), 57-68 (H2CO3
 *   reduction, iron dissolution, mixed potential); with H2S, Eqs 19-28 (water
 *   chemistry), 69-77 (H2S reduction, H2O reduction slowed by H2S), 82-84 (iron
 *   dissolution through adsorbed HS-) and section 3.4.1 (H2CO3 reduction slowed
 *   by H2S).
 * - Nesic, Li, Huang & Sormaz, CORROSION/2009 paper 09572, Eq 19-21: the flow
 *   factor in the CO2 hydration limiting current, which the 2018 manual uses
 *   (Eq 63) without defining.
 *
 * The steady-state CO2 and H2S model is implemented: no organic acids, oxygen
 * or protective iron carbonate and iron sulfide layers (the manual's transient
 * model). Salt enters only through the ionic strength in the CO2 equilibrium
 * constants, as in the manual (its H2S constants have no salt term).
 *
 * With any H2S the anodic and some cathodic kinetics switch to the manual's H2S
 * forms, so the rate jumps between no H2S and a trace of it, as in the manual's
 * Figures 15 and 33. Departures from the manual:
 *
 * - The H2CO3 diffusion coefficient is not given; 2.00e-9 m2/s at 20 °C is used
 *   (Nesic, Postlethwaite & Olsen, Corrosion 52(4), 1996, the model's basis).
 * - The reference water viscosity is printed as 1.002 kg/(m s); it is 1.002e-3.
 * - Hydrogen's partial pressure in the reversible potential is 1 bar (Eq 61) for
 *   all the cathodic reactions, so that term vanishes.
 * - Eq 26 prints "Log(Tk)"; it is the natural logarithm (that gives pKa 7.0 at
 *   25 °C; log10 gives nonsense).
 * - For H2O reduction with H2S, the text gives a reaction order in H2S of 0.1
 *   but Eq 77 uses -0.2; Eq 77 is followed.
 */

import {
  choiceInput,
  InputError,
  numberInput,
  type Curves,
  type Model,
  type Rate,
  type Values,
} from "../core.ts";
import { formatThousands } from "../format.ts";
import { MAX_PRESSURE_BAR } from "../thermo.ts";

const R = 8.314; // J/(mol K)
const F = 96485.0; // C/mol
const T_REF_K = 293.15;
const C_REF_MOLAR = 1e-4; // reference H+ and H2CO3 concentration for exchange currents
const K_HYD = 2.58e-3; // CO2 hydration equilibrium constant (Eq 12)
const D_REF_H = 9.31e-9; // m2/s at 20 °C
const D_REF_H2CO3 = 2.0e-9; // m2/s at 20 °C; not in the manual, see above
const D_REF_H2S = 1.61e-9; // m2/s at 20 °C (Eq 76)
const K_HS_ADSORPTION = 3.5e6; // L/mol, Langmuir constant for HS- on iron (Eq 84)
const MU_REF = 1.002e-3; // kg/(m s) at 20 °C
const E_REV_FE_V = -0.488; // X-65 steel, V vs SHE
const IRON_MOLAR_MASS = 55.845e-3; // kg/mol
const IRON_DENSITY = 7870.0; // kg/m3
const SECONDS_PER_YEAR = 365 * 24 * 3600;
// Pipe correlation of Berger & Hau is for turbulent flow.
const MIN_TURBULENT_REYNOLDS = 5000;

export const GEOMETRIES = ["pipe", "rotating_cylinder"] as const;
export type Geometry = (typeof GEOMETRIES)[number];
/** Default polarization sweep: offsets from the corrosion potential (V), and number of points. */
export const DEFAULT_SWEEP_V: readonly [number, number] = [-0.7, 0.3];
export const DEFAULT_SWEEP_POINTS = 201;

function arrhenius(enthalpyJMol: number, temperatureK: number): number {
  return Math.exp((-enthalpyJMol / R) * (1 / temperatureK - 1 / T_REF_K));
}

function fahrenheit(temperatureC: number): number {
  return (temperatureC * 9) / 5 + 32;
}

/** Henry's constant Ksol, mol/(L bar) (Eq 11). */
export function co2Solubility(temperatureC: number, ionicStrength = 0.0): number {
  const tf = fahrenheit(temperatureC);
  const exponent = 2.27 + 5.65e-3 * tf - 8.06e-6 * tf ** 2 + 0.075 * ionicStrength;
  return (14.5 / 1.00258) * 10 ** -exponent;
}

/** Henry's constant Ksol(H2S), mol/(L bar) (Eq 25). */
export function h2sSolubility(temperatureC: number): number {
  const tk = temperatureC + 273.15;
  return 10 ** -(634.27 + 0.2709 * tk - 0.00011132 * tk ** 2 - 16719 / tk - 261.9 * Math.log10(tk));
}

/** First dissociation constant of H2S, Khs, mol/L (Eq 26, with the natural log). */
export function h2sDissociation(temperatureC: number): number {
  const tk = temperatureC + 273.15;
  return 10 ** (782.43945 + 0.36126 * tk - 0.00016722 * tk ** 2 - 20565.7315 / tk - 142.7417222 * Math.log(tk));
}

/** Second dissociation constant of H2S, Kbs, mol/L (Eq 27). */
export function bisulfideDissociation(temperatureC: number): number {
  const tk = temperatureC + 273.15;
  return 10 ** (-23.93 + 0.030446 * tk - 2.4831e-5 * tk ** 2);
}

/** pH of water in equilibrium with CO2 (Eqs 11-16). */
export function co2WaterPh(
  temperatureC: number,
  pressureBar: number,
  co2Bar: number,
  ionicStrength = 0.0,
): number {
  return waterPh(temperatureC, pressureBar, co2Bar, 0.0, ionicStrength);
}

/**
 * pH of water in equilibrium with CO2 and H2S (Eqs 11-16, 19-28, open system).
 * Salt only changes the equilibrium constants: its ions balance each other, so
 * they drop out of the charge balance (Eq 17).
 */
export function waterPh(
  temperatureC: number,
  pressureBar: number,
  co2Bar: number,
  h2sBar = 0.0,
  ionicStrength = 0.0,
): number {
  const tf = fahrenheit(temperatureC);
  const tk = temperatureC + 273.15;
  const p = pressureBar;
  const i = ionicStrength;
  const kCa =
    387.6 * 10 ** -(6.41 - 1.594e-3 * tf + 8.52e-6 * tf ** 2 - 3.07e-5 * p - 0.4772 * i ** 0.5 + 0.118 * i); // Eq 13
  const kBi =
    10 ** -(10.61 - 4.97e-3 * tf + 1.331e-5 * tf ** 2 - 2.624e-5 * p - 1.66 * i ** 0.5 + 0.34661 * i); // Eq 14
  const kWa = 10 ** -(29.3868 - 0.0737549 * tk + 7.47881e-5 * tk ** 2); // Eq 15
  const h2co3 = K_HYD * co2Solubility(temperatureC, ionicStrength) * co2Bar;
  const h2s = h2sSolubility(temperatureC) * h2sBar;
  const kHs = h2sDissociation(temperatureC);
  const kBs = bisulfideDissociation(temperatureC);

  // Eqs 16 and 28 combined, increasing in h.
  const imbalance = (h: number): number => {
    const carbonate = (kCa * h2co3) / h + (2 * kCa * kBi * h2co3) / h ** 2;
    const sulfide = (kHs * h2s) / h + (2 * kHs * kBs * h2s) / h ** 2;
    return h - carbonate - sulfide - kWa / h;
  };

  let low = -14.0; // log10 of H+ concentration
  let high = 0.0;
  for (let k = 0; k < 200; k++) {
    const mid = (low + high) / 2;
    if (imbalance(10 ** mid) > 0) high = mid;
    else low = mid;
  }
  return -(low + high) / 2;
}

/** kg/m3 (Eq 43). */
export function waterDensity(temperatureC: number): number {
  return 1152.3 - 0.5116 * (temperatureC + 273.15);
}

/** kg/(m s) (Eq 44). */
export function waterViscosity(temperatureC: number): number {
  const d = 20 - temperatureC;
  return MU_REF * 10 ** ((1.3272 * d - 0.001053 * d ** 2) / (temperatureC + 105));
}

/** Stokes-Einstein temperature correction (Eq 42). */
export function diffusivity(reference: number, temperatureC: number): number {
  const tk = temperatureC + 273.15;
  return (((reference * tk) / T_REF_K) * MU_REF) / waterViscosity(temperatureC);
}

/** m/s, from the pipe (Eq 41) or rotating cylinder (Eq 40) correlation. */
export function massTransferCoefficient(
  geometry: Geometry,
  temperatureC: number,
  velocityMS: number,
  diameterM: number,
  d: number,
): number {
  const rho = waterDensity(temperatureC);
  const mu = waterViscosity(temperatureC);
  const re = (rho * velocityMS * diameterM) / mu;
  const sc = mu / (rho * d);
  const sh = geometry === "pipe" ? 0.0165 * re ** 0.86 * sc ** 0.33 : 0.0791 * re ** 0.7 * sc ** 0.356;
  return (sh * d) / diameterM;
}

/** Charge transfer and mass transfer in series; zero when the reactant is absent. */
function limited(chargeTransfer: number, limiting: number): number {
  if (chargeTransfer === 0 || limiting === 0) return 0.0;
  return 1 / (1 / chargeTransfer + 1 / limiting);
}

/** Exchange and limiting currents (A/m²), Tafel slopes (V/decade) and the H+ reversible potential (V vs SHE). */
interface Kinetics {
  readonly i0H: number;
  readonly i0H2o: number;
  readonly i0H2co3: number;
  readonly i0H2s: number;
  readonly i0Fe: number;
  readonly iLimH: number;
  readonly iLimH2co3: number;
  readonly iLimH2s: number;
  readonly bC: number;
  readonly bA: number;
  readonly eRevH: number;
}

/** Each cathodic current at a potential (V vs SHE), in A/m². H2S reduction only when there is H2S. */
function cathodicCurrents(k: Kinetics, e: number): Record<string, number> {
  const tafel = 10 ** (-(e - k.eRevH) / k.bC);
  const currents: Record<string, number> = {
    h_reduction_a_m2: limited(k.i0H * tafel, k.iLimH), // Eq 34
    h2co3_reduction_a_m2: limited(k.i0H2co3 * tafel, k.iLimH2co3),
  };
  if (k.iLimH2s) currents.h2s_reduction_a_m2 = limited(k.i0H2s * tafel, k.iLimH2s); // Eq 70
  currents.h2o_reduction_a_m2 = k.i0H2o * tafel; // Eq 45
  return currents;
}

/** Iron dissolution current at a potential (V vs SHE), in A/m² (Eq 66). */
function anodicCurrent(k: Kinetics, e: number): number {
  return k.i0Fe * 10 ** ((e - E_REV_FE_V) / k.bA);
}

/** Eq 68, by bisection: anodic minus cathodic current increases with potential. */
function corrosionPotential(k: Kinetics): number {
  let low = -2.0;
  let high = 1.0;
  for (let step = 0; step < 200; step++) {
    const mid = (low + high) / 2;
    const cathodic = Object.values(cathodicCurrents(k, mid)).reduce((total, c) => total + c, 0);
    if (anodicCurrent(k, mid) > cathodic) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}

interface Setup {
  kinetics: Kinetics;
  /** Water chemistry and flow, for the result's components. */
  details: Record<string, number>;
  flowFactor: number;
  warnings: string[];
}

/** The electrode kinetics, plus water chemistry and flow details for the result. */
function setUp(values: Values): Setup {
  const t = values.temperature_c as number;
  const tk = t + 273.15;
  const pressure = values.pressure_bar as number;
  const co2Percent = values.co2_mol_percent as number;
  const h2sPercent = values.h2s_mol_percent as number;
  const velocity = values.velocity_m_s as number;
  const diameter = values.diameter_m as number;
  const ionicStrength = values.ionic_strength_molar as number;
  const geometry = values.geometry as Geometry;
  const warnings: string[] = [];
  if (co2Percent + h2sPercent > 100) {
    throw new InputError({ h2s_mol_percent: "CO2 and H2S together must be at most 100 mol%" });
  }
  const co2Bar = (pressure * co2Percent) / 100;
  const h2sBar = (pressure * h2sPercent) / 100;
  const ph = (values.ph as number | null) ?? waterPh(t, pressure, co2Bar, h2sBar, ionicStrength);
  const h = 10 ** -ph; // mol/L
  const co2 = co2Solubility(t, ionicStrength) * co2Bar; // mol/L, Eq 2
  const h2co3 = K_HYD * co2; // mol/L, Eq 4
  const h2s = h2sSolubility(t) * h2sBar; // mol/L, Eq 20
  const bisulfide = (h2sDissociation(t) * h2s) / h; // mol/L, Eq 22
  const sour = h2s > 0;
  if (sour) {
    warnings.push(
      "Iron sulfide layers are not modelled, so this is the rate on a clean surface. " +
        "Over long exposures, the manual found the model over-predicts sour corrosion " +
        "10 to 50 times",
    );
  }

  const dH = diffusivity(D_REF_H, t);
  const dH2co3 = diffusivity(D_REF_H2CO3, t);
  const kmH = massTransferCoefficient(geometry, t, velocity, diameter, dH);
  const kmH2co3 = massTransferCoefficient(geometry, t, velocity, diameter, dH2co3);
  const kmH2s = massTransferCoefficient(geometry, t, velocity, diameter, diffusivity(D_REF_H2S, t));
  const reynolds = (waterDensity(t) * velocity * diameter) / waterViscosity(t);
  if (geometry === "pipe" && reynolds < MIN_TURBULENT_REYNOLDS) {
    warnings.push(
      `The Reynolds number (${formatThousands(reynolds)}) is below ${MIN_TURBULENT_REYNOLDS}, but ` +
        "the pipe mass transfer correlation assumes turbulent flow",
    );
  }

  // Limiting currents, A/m2 (concentrations converted to mol/m3).
  const iLimH = kmH * F * h * 1000; // Eq 39
  const kHydForward = 10 ** (329.85 - 110.541 * Math.log10(tk) - 17265.4 / tk); // Eq 64, 1/s
  const reactionLayer = Math.sqrt((dH2co3 * K_HYD) / kHydForward); // 2009 Eq 21
  const massTransferLayer = dH2co3 / kmH2co3; // 2009 Eq 20
  const flowFactor = 1 / Math.tanh(massTransferLayer / reactionLayer); // 2009 Eq 19
  const iLimH2co3 = flowFactor * F * co2 * 1000 * Math.sqrt(dH2co3 * K_HYD * kHydForward); // Eq 63

  const hRatio = h / C_REF_MOLAR;
  let i0H2o: number;
  let i0H2co3Ref: number;
  let i0H2s: number;
  let i0Fe: number;
  let coverage = 0;
  if (sour) {
    const h2sRatio = h2s / C_REF_MOLAR;
    coverage = (K_HS_ADSORPTION * bisulfide) / (1 + K_HS_ADSORPTION * bisulfide); // Eq 84
    i0H2o = 1e-6 * h2sRatio ** -0.2 * hRatio ** -0.5 * arrhenius(90e3, tk); // Eq 77
    i0H2co3Ref = 0.0028; // section 3.4.1: 4 times lower with H2S
    i0H2s = 6e-4 * h2sRatio ** 0.5 * hRatio ** -0.5 * arrhenius(60e3, tk); // Eq 73
    i0Fe = 0.25 * coverage * arrhenius(37.5e3, tk); // Eq 83
  } else {
    i0H2o = 2e-5 * hRatio ** -0.5 * arrhenius(30e3, tk); // Eq 46
    i0H2co3Ref = 0.014; // Eq 62
    i0H2s = 0.0;
    i0Fe = 1.0 * arrhenius(37.5e3, tk); // section 3.2.2
  }
  const kinetics: Kinetics = {
    i0H: 0.03 * hRatio ** 0.5 * arrhenius(30e3, tk), // Eq 38
    i0H2o,
    i0H2co3: i0H2co3Ref * (h2co3 / C_REF_MOLAR) ** 0.5 * hRatio ** -0.5 * arrhenius(50e3, tk),
    i0H2s,
    i0Fe,
    iLimH,
    iLimH2co3,
    iLimH2s: kmH2s * F * h2s * 1000, // Eq 74
    bC: (2.303 * R * tk) / (0.5 * F), // Eq 36, V/decade
    bA: (2.303 * R * tk) / (1.5 * F), // Eq 52
    eRevH: ((-2.303 * R * tk) / F) * ph, // Eq 37 with p_H2 = 1 bar
  };
  const details: Record<string, number> = {
    co2_partial_pressure_bar: co2Bar,
    ph,
    dissolved_co2_mol_l: co2,
  };
  if (sour) {
    details.h2s_partial_pressure_bar = h2sBar;
    details.dissolved_h2s_mol_l = h2s;
    details.bisulfide_mol_l = bisulfide;
    details.bisulfide_coverage = coverage;
  }
  details.reynolds_number = reynolds;
  return { kinetics, details, flowFactor, warnings };
}

export const freecorp: Model = {
  id: "freecorp",
  name: "FREECORP 2.0 (Ohio University, 2018)",
  description:
    "An electrochemical model of CO2 and H2S corrosion of bare carbon steel. It balances " +
    "the reduction of H+, H2CO3, H2S and water against iron dissolution to find the " +
    "corrosion potential, and includes the effect of flow on mass transfer. Protective " +
    "iron carbonate and iron sulfide layers are not modelled, so the rate is for a clean " +
    "surface.",
  reference:
    "Nesic et al., FREECORP 2.0 Theoretical Background and Verification, ICMT, Ohio " +
    "University (2018); flow factor from Nesic et al., CORROSION/2009 paper 09572",
  inputs: [
    numberInput("temperature_c", "Temperature", "°C", { above: 0, maximum: 150, recommended: [1, 120] }),
    numberInput("pressure_bar", "Total pressure", "bar", { above: 0, maximum: MAX_PRESSURE_BAR }),
    numberInput("co2_mol_percent", "CO2 in gas", "mol%", { minimum: 0, maximum: 100 }),
    numberInput("h2s_mol_percent", "H2S in gas (1 mol% = 10,000 ppm)", "mol%", {
      default: 0.0,
      minimum: 0,
      maximum: 100,
    }),
    numberInput("velocity_m_s", "Liquid velocity (or surface speed, for a rotating cylinder)", "m/s", {
      above: 0,
      maximum: 100,
      recommended: [0.001, 20],
    }),
    numberInput("diameter_m", "Pipe or cylinder diameter", "m", { above: 0, recommended: [0.01, 1] }),
    numberInput("ph", "pH (leave blank to calculate it from the dissolved CO2 and H2S)", "", {
      default: null,
      minimum: 0,
      maximum: 14,
      recommended: [3, 7],
    }),
    numberInput("ionic_strength_molar", "Ionic strength (1 wt% NaCl is about 0.17)", "mol/L", {
      default: 0.0,
      minimum: 0,
      maximum: 5,
      recommended: [0, 1],
    }),
    choiceInput(
      "geometry",
      "Flow geometry (a pipe, or a rotating cylinder as used in lab tests)",
      GEOMETRIES,
      "pipe",
    ),
  ],

  calculate(values: Values): Rate {
    const { kinetics, details, flowFactor, warnings } = setUp(values);
    const eCorr = corrosionPotential(kinetics);
    const iCorr = anodicCurrent(kinetics, eCorr);
    const mmPerYear =
      ((iCorr * IRON_MOLAR_MASS) / (2 * F * IRON_DENSITY)) * SECONDS_PER_YEAR * 1000;
    const components: Record<string, number> = {
      ...details,
      corrosion_potential_v_she: eCorr,
      corrosion_current_a_m2: iCorr,
      ...cathodicCurrents(kinetics, eCorr),
      h_limiting_current_a_m2: kinetics.iLimH,
      h2co3_limiting_current_a_m2: kinetics.iLimH2co3,
    };
    if (kinetics.iLimH2s) components.h2s_limiting_current_a_m2 = kinetics.iLimH2s;
    components.flow_factor = flowFactor; // listed last, after the currents
    return { mmPerYear, components, warnings };
  },

  polarizationCurves(values: Values, potentials: readonly number[] | null): Curves {
    const { kinetics, warnings } = setUp(values);
    const eCorr = corrosionPotential(kinetics);
    let sweep = potentials;
    if (sweep === null) {
      const low = eCorr + DEFAULT_SWEEP_V[0];
      const high = eCorr + DEFAULT_SWEEP_V[1];
      const step = (high - low) / (DEFAULT_SWEEP_POINTS - 1);
      sweep = Array.from({ length: DEFAULT_SWEEP_POINTS }, (_, k) => low + k * step);
    }
    const cathodic = sweep.map((e) => cathodicCurrents(kinetics, e));
    const names = Object.keys(cathodic[0] ?? {});
    return {
      potentials: [...sweep],
      cathodic: Object.fromEntries(names.map((name) => [name, cathodic.map((c) => c[name] as number)])),
      anodic: { iron_dissolution_a_m2: sweep.map((e) => anodicCurrent(kinetics, e)) },
      corrosionPotential: eCorr,
      corrosionCurrent: anodicCurrent(kinetics, eCorr),
      referenceElectrode: "SHE",
      warnings,
    };
  },
};

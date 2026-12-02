/** CO2 thermodynamics shared between models. Temperature in °C, pressure in bar. */

import { celsiusToKelvin } from "./units.ts";

export const MAX_FUGACITY_PRESSURE_BAR = 250.0;
/**
 * Highest total pressure any model accepts: the top of the range in de Waard,
 * Lotz & Milliams 1991 (Figure 3) and of NeqSim's NORSOK M-506 fugacity input.
 */
export const MAX_PRESSURE_BAR = 1000.0;

/**
 * log10(phi) = P (0.0031 - 1.4/T). Smith & de Waard 2005, Eq 3; the same as
 * Fsystem in de Waard, Lotz & Milliams 1991, Eq 3. P is capped at 250 bar as
 * in NORSOK M-506.
 */
export function co2FugacityCoefficient(temperatureC: number, pressureBar: number): number {
  const temperatureK = celsiusToKelvin(temperatureC);
  const pressure = Math.min(pressureBar, MAX_FUGACITY_PRESSURE_BAR);
  return 10 ** (pressure * (0.0031 - 1.4 / temperatureK));
}

/** CO2 fugacity in bar. */
export function co2Fugacity(temperatureC: number, pressureBar: number, co2MolPercent: number): number {
  const partialPressure = (pressureBar * co2MolPercent) / 100;
  return partialPressure * co2FugacityCoefficient(temperatureC, pressureBar);
}

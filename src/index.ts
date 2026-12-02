/**
 * corrode: CO2 and H2S corrosion-rate models for carbon steel.
 *
 *     import { predict, polarization, listModels } from "corrode";
 *     const result = predict("freecorp", { temperature_c: 60, pressure_bar: 10, ... });
 *     result.rate_mm_per_year;
 */

export {
  CalculationError,
  InputError,
  NoPolarizationError,
  type CorrosionResult,
  type InputSpec,
  type InputType,
  type Inputs,
  type InputValue,
  type Model,
  type ModelDescription,
  type Polarization,
} from "./core.ts";
export { formatG } from "./format.ts";
export {
  compare,
  describe,
  getModel,
  listModels,
  polarization,
  predict,
  UnknownModelError,
  type Comparison,
} from "./registry.ts";
export { co2Fugacity, co2FugacityCoefficient } from "./thermo.ts";
export {
  celsiusToKelvin,
  fahrenheitToCelsius,
  mmPerYearToMpy,
  pressureToBar,
  temperatureToCelsius,
} from "./units.ts";
export { coverage, markdownReport, validate, type Case, type Check, type Expectation } from "./validation.ts";

/**
 * Building blocks shared by every corrosion model.
 *
 * Results use the same JSON shape as pycorr (snake_case keys such as
 * `rate_mm_per_year`), since input and component names carry their units.
 */

import { formatG } from "./format.ts";
import { mmPerYearToMpy } from "./units.ts";

export type InputValue = number | string | boolean | null | undefined;
export type Inputs = Readonly<Record<string, InputValue>>;

/** Invalid model inputs. `errors` maps each input name to its problem. */
export class InputError extends Error {
  readonly errors: Readonly<Record<string, string>>;

  constructor(errors: Record<string, string>) {
    super(
      Object.entries(errors)
        .map(([name, problem]) => `${name}: ${problem}`)
        .join("; "),
    );
    this.name = "InputError";
    this.errors = { ...errors };
  }
}

/** A model produced a rate that is not a finite, non-negative number. */
export class CalculationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CalculationError";
  }
}

/** Asked for polarization curves from a model that has none. */
export class NoPolarizationError extends Error {
  constructor(modelId: string) {
    super(`${modelId} has no polarization curves`);
    this.name = "NoPolarizationError";
  }
}

export type InputType = "number" | "boolean" | "choice";

/** One input of a model: what `describe()` lists, and what validation checks. */
export interface InputSpec {
  readonly name: string;
  readonly type: InputType;
  readonly required: boolean;
  readonly default: number | string | boolean | null;
  readonly label: string;
  readonly unit: string;
  /** Inclusive hard limits. */
  readonly minimum: number | null;
  readonly maximum: number | null;
  /** Exclusive lower limit. */
  readonly above: number | null;
  /** Outside this range the model still runs, with a warning. */
  readonly recommended: readonly [number, number] | null;
  readonly choices: readonly string[] | null;
}

interface NumberOptions {
  /** Omit for a required input; null for an optional one with no default. */
  default?: number | null;
  minimum?: number;
  maximum?: number;
  above?: number;
  recommended?: readonly [number, number];
}

/** A number input. `unit` may be "" for dimensionless values such as pH. */
export function numberInput(
  name: string,
  label: string,
  unit: string,
  options: NumberOptions = {},
): InputSpec {
  const required = !("default" in options);
  return {
    name,
    type: "number",
    required,
    default: required ? null : (options.default ?? null),
    label,
    unit,
    minimum: options.minimum ?? null,
    maximum: options.maximum ?? null,
    above: options.above ?? null,
    recommended: options.recommended ?? null,
    choices: null,
  };
}

export function booleanInput(name: string, label: string, defaultValue: boolean): InputSpec {
  return {
    name,
    type: "boolean",
    required: false,
    default: defaultValue,
    label,
    unit: "",
    minimum: null,
    maximum: null,
    above: null,
    recommended: null,
    choices: null,
  };
}

export function choiceInput(
  name: string,
  label: string,
  choices: readonly string[],
  defaultValue: string,
): InputSpec {
  return {
    name,
    type: "choice",
    required: false,
    default: defaultValue,
    label,
    unit: "",
    minimum: null,
    maximum: null,
    above: null,
    recommended: null,
    choices: [...choices],
  };
}

/** What a model's `calculate` returns. */
export interface Rate {
  readonly mmPerYear: number;
  readonly components: Readonly<Record<string, number>>;
  readonly warnings: readonly string[];
}

/** A predicted corrosion rate and the intermediate values behind it. */
export interface CorrosionResult {
  readonly model_id: string;
  readonly rate_mm_per_year: number;
  /** Mils (thousandths of an inch) per year. */
  readonly rate_mpy: number;
  readonly components: Readonly<Record<string, number>>;
  readonly warnings: readonly string[];
}

/**
 * Current density of each electrode reaction against potential (an Evans
 * diagram). Every current is a magnitude in A/m² at each of `potentials_v`,
 * except `net_a_m2`, which is signed.
 */
export interface Polarization {
  readonly potentials_v: readonly number[];
  readonly cathodic: Readonly<Record<string, readonly number[]>>;
  readonly anodic: Readonly<Record<string, readonly number[]>>;
  readonly total_cathodic_a_m2: readonly number[];
  readonly total_anodic_a_m2: readonly number[];
  /** Anodic minus cathodic: what a potentiodynamic sweep measures. */
  readonly net_a_m2: readonly number[];
  readonly corrosion_potential_v: number;
  readonly corrosion_current_a_m2: number;
  readonly reference_electrode: string;
  readonly warnings: readonly string[];
}

/** What a model's `polarizationCurves` returns; the totals are added for it. */
export interface Curves {
  readonly potentials: readonly number[];
  readonly cathodic: Readonly<Record<string, readonly number[]>>;
  readonly anodic: Readonly<Record<string, readonly number[]>>;
  readonly corrosionPotential: number;
  readonly corrosionCurrent: number;
  readonly referenceElectrode: string;
  readonly warnings: readonly string[];
}

/** Validated inputs, with defaults filled in. */
export type Values = Readonly<Record<string, number | string | boolean | null>>;

/** A corrosion model. See "Adding a model" in the README. */
export interface Model {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly reference: string;
  readonly inputs: readonly InputSpec[];
  /** Compute the rate from validated inputs. May throw InputError for combinations. */
  calculate(values: Values): Rate;
  /**
   * For models built from electrode kinetics. `potentials` (V vs the model's
   * reference electrode) may be null, for the model's own range.
   */
  polarizationCurves?(values: Values, potentials: readonly number[] | null): Curves;
}

/** Everything a page needs to build a model's form. */
export interface ModelDescription {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly reference: string;
  /** Whether the model can give polarization curves. */
  readonly polarization: boolean;
  readonly inputs: readonly InputSpec[];
}

export function describeModel(model: Model): ModelDescription {
  return {
    id: model.id,
    name: model.name,
    description: model.description,
    reference: model.reference,
    polarization: model.polarizationCurves !== undefined,
    inputs: model.inputs.map((spec) => ({
      ...spec,
      recommended: spec.recommended ? [...spec.recommended] : null,
      choices: spec.choices ? [...spec.choices] : null,
    })) as InputSpec[],
  };
}

/** Validate inputs, calculate, and return the result. */
export function runModel(model: Model, inputs: Inputs): CorrosionResult {
  const { values, warnings } = validateInputs(model, inputs);
  const rate = model.calculate(values);
  if (!Number.isFinite(rate.mmPerYear) || rate.mmPerYear < 0) {
    throw new CalculationError(`${model.id} produced an invalid rate: ${rate.mmPerYear}`);
  }
  return {
    model_id: model.id,
    rate_mm_per_year: rate.mmPerYear,
    rate_mpy: mmPerYearToMpy(rate.mmPerYear),
    components: { ...rate.components },
    warnings: [...warnings, ...rate.warnings],
  };
}

/** Validate inputs and return each reaction's current against potential. */
export function runPolarization(
  model: Model,
  inputs: Inputs,
  potentials: readonly number[] | null = null,
): Polarization {
  if (!model.polarizationCurves) throw new NoPolarizationError(model.id);
  if (potentials !== null) {
    const ok =
      potentials.length > 0 && potentials.every((e) => typeof e === "number" && Number.isFinite(e));
    if (!ok) throw new InputError({ potentials: "must be one or more finite numbers" });
  }
  const { values, warnings } = validateInputs(model, inputs);
  const curves = model.polarizationCurves(values, potentials);
  const totalCathodic = sumSeries(Object.values(curves.cathodic), curves.potentials.length);
  const totalAnodic = sumSeries(Object.values(curves.anodic), curves.potentials.length);
  return {
    potentials_v: [...curves.potentials],
    cathodic: copySeries(curves.cathodic),
    anodic: copySeries(curves.anodic),
    total_cathodic_a_m2: totalCathodic,
    total_anodic_a_m2: totalAnodic,
    net_a_m2: totalAnodic.map((a, k) => a - (totalCathodic[k] ?? 0)),
    corrosion_potential_v: curves.corrosionPotential,
    corrosion_current_a_m2: curves.corrosionCurrent,
    reference_electrode: curves.referenceElectrode,
    warnings: [...warnings, ...curves.warnings],
  };
}

function sumSeries(series: readonly (readonly number[])[], length: number): number[] {
  // Added in the same order as Python's sum(), so totals match pycorr exactly.
  return Array.from({ length }, (_, k) => series.reduce((total, s) => total + (s[k] ?? 0), 0));
}

function copySeries(
  series: Readonly<Record<string, readonly number[]>>,
): Record<string, number[]> {
  return Object.fromEntries(Object.entries(series).map(([name, values]) => [name, [...values]]));
}

/** Check every input against its spec. Throws InputError listing every problem. */
export function validateInputs(
  model: Model,
  inputs: Inputs,
): { values: Values; warnings: string[] } {
  const known = new Set(model.inputs.map((spec) => spec.name));
  const errors: Record<string, string> = {};
  for (const name of Object.keys(inputs)) {
    if (!known.has(name)) errors[name] = "unknown input";
  }
  const values: Record<string, number | string | boolean | null> = {};
  const warnings: string[] = [];
  for (const spec of model.inputs) {
    const value = inputs[spec.name];
    if (value === null || value === undefined) {
      if (spec.required) errors[spec.name] = "required";
      values[spec.name] = spec.default;
      continue;
    }
    if (spec.type === "choice") {
      if (typeof value !== "string" || !spec.choices?.includes(value)) {
        errors[spec.name] = `must be one of: ${(spec.choices ?? []).join(", ")}`;
      } else {
        values[spec.name] = value;
      }
      continue;
    }
    if (spec.type === "boolean") {
      if (typeof value !== "boolean") errors[spec.name] = "must be true or false";
      else values[spec.name] = value;
      continue;
    }
    const problem = checkNumber(value, spec);
    if (problem) {
      errors[spec.name] = problem;
      continue;
    }
    const number = value as number;
    values[spec.name] = number;
    if (spec.recommended) {
      const [low, high] = spec.recommended;
      if (!(low <= number && number <= high)) {
        const name = spec.label.split(" (")[0]; // without the explanation
        const unit = spec.unit ? ` ${spec.unit}` : "";
        warnings.push(
          `${name} of ${formatG(number)}${unit} is outside the recommended range of ` +
            `${formatG(low)} to ${formatG(high)}${unit}`,
        );
      }
    }
  }
  if (Object.keys(errors).length > 0) throw new InputError(errors);
  return { values, warnings };
}

function checkNumber(value: InputValue, spec: InputSpec): string | null {
  if (typeof value !== "number") return "must be a number";
  if (!Number.isFinite(value)) return "must be finite";
  if (spec.above !== null && value <= spec.above) {
    return `must be greater than ${formatG(spec.above)}`;
  }
  if (spec.minimum !== null && value < spec.minimum) return `must be at least ${formatG(spec.minimum)}`;
  if (spec.maximum !== null && value > spec.maximum) return `must be at most ${formatG(spec.maximum)}`;
  return null;
}

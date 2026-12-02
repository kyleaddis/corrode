/** Finding and running models. */

import {
  CalculationError,
  describeModel,
  InputError,
  runModel,
  runPolarization,
  type CorrosionResult,
  type Inputs,
  type Model,
  type ModelDescription,
  type Polarization,
} from "./core.ts";
import { deWaard1991, deWaard1995 } from "./models/dewaard.ts";
import { freecorp } from "./models/freecorp.ts";
import { norsokM506 } from "./models/norsok.ts";

/** Every model, ordered by id. */
const MODELS: readonly Model[] = [deWaard1991, deWaard1995, freecorp, norsokM506].toSorted((a, b) =>
  a.id < b.id ? -1 : a.id > b.id ? 1 : 0,
);

/** No model has the requested id. */
export class UnknownModelError extends Error {
  constructor(modelId: string) {
    const known = MODELS.map((m) => m.id).join(", ");
    super(`unknown model '${modelId}' (available: ${known})`);
    this.name = "UnknownModelError";
  }
}

/** All models, ordered by id. */
export function listModels(): readonly Model[] {
  return MODELS;
}

export function getModel(modelId: string): Model {
  const model = MODELS.find((m) => m.id === modelId);
  if (!model) throw new UnknownModelError(modelId);
  return model;
}

/** What a page needs to build each model's form. */
export function describe(modelId: string): ModelDescription {
  return describeModel(getModel(modelId));
}

/** Run one model. Throws InputError for invalid inputs. */
export function predict(modelId: string, inputs: Inputs): CorrosionResult {
  return runModel(getModel(modelId), inputs);
}

/**
 * Each electrode reaction's current against potential, for models built from
 * electrode kinetics (`describe(id).polarization`). Potentials are V vs the
 * result's `reference_electrode`; null gives the model's own range around the
 * corrosion potential. Throws NoPolarizationError for other models.
 */
export function polarization(
  modelId: string,
  inputs: Inputs,
  potentials: readonly number[] | null = null,
): Polarization {
  return runPolarization(getModel(modelId), inputs, potentials);
}

/** Results by model id, plus the reason each other model was skipped. */
export interface Comparison {
  readonly results: Readonly<Record<string, CorrosionResult>>;
  readonly skipped: Readonly<Record<string, string>>;
}

/**
 * Run several models (default: all) on the same conditions. Each model gets
 * only the inputs it uses. Models that cannot run on these conditions, or fail
 * numerically, are reported in `skipped`, with the error's message. An input
 * that no selected model uses is an InputError, since it is probably a typo.
 */
export function compare(inputs: Inputs, modelIds: readonly string[] | null = null): Comparison {
  const models = (modelIds ?? MODELS.map((m) => m.id)).map(getModel);
  const known = new Set(models.flatMap((m) => m.inputs.map((spec) => spec.name)));
  const unknown = Object.keys(inputs).filter((name) => !known.has(name));
  if (unknown.length > 0) {
    throw new InputError(Object.fromEntries(unknown.map((name) => [name, "unknown input"])));
  }
  const results: Record<string, CorrosionResult> = {};
  const skipped: Record<string, string> = {};
  for (const model of models) {
    const names = new Set(model.inputs.map((spec) => spec.name));
    const accepted = Object.fromEntries(Object.entries(inputs).filter(([name]) => names.has(name)));
    try {
      results[model.id] = runModel(model, accepted);
    } catch (error) {
      if (error instanceof InputError || error instanceof CalculationError) {
        skipped[model.id] = error.message;
      } else {
        throw error;
      }
    }
  }
  return { results, skipped };
}

import { expect } from "vitest";
import { InputError } from "../src/index.ts";

/** Like pytest.approx: relative tolerance, with an absolute floor for values near zero. */
export function expectApprox(actual: number, expected: number, rel = 1e-6, abs = 1e-12): void {
  const tolerance = Math.max(rel * Math.abs(expected), abs);
  if (!(Math.abs(actual - expected) <= tolerance)) {
    expect.fail(`${actual} is not within ${tolerance} of ${expected}`);
  }
}

/** The InputError a call throws; fails the test if it throws nothing or something else. */
export function inputErrorOf(call: () => unknown): InputError {
  try {
    call();
  } catch (error) {
    if (error instanceof InputError) return error;
    throw error;
  }
  return expect.fail("expected an InputError");
}

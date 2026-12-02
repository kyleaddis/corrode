/** Comparing models with published results (see data/validation.ts). */

import type { Inputs } from "./core.ts";
import { CASES, GAPS } from "./data/validation.ts";
import { formatG } from "./format.ts";
import { listModels, polarization, predict } from "./registry.ts";

export const KINDS = ["author", "worked-example", "independent", "measured"] as const;
export type Kind = (typeof KINDS)[number];
/**
 * Kinds that show a model agrees with its authors or with reality. The others
 * only show that the arithmetic agrees with someone else's.
 */
const PRIMARY_KINDS: readonly Kind[] = ["author", "measured"];

export interface Expectation {
  readonly quantity: string;
  readonly printed: number;
  readonly basis: string;
  readonly low?: number;
  readonly high?: number;
  /** A point on a polarization curve: the current at this potential (V vs SHE). */
  readonly potential_v?: number;
}

export interface Case {
  readonly id: string;
  readonly model: string;
  readonly kind: Kind;
  readonly source: string;
  readonly locator: string;
  readonly url: string;
  readonly inputs: Inputs;
  readonly expect: readonly Expectation[];
}

export interface Gap {
  readonly model: string;
  readonly text: string;
}

/** One published number beside the calculated one. */
export interface Check {
  readonly case: Case;
  readonly expectation: Expectation;
  readonly calculated: number;
  /** Null when the comparison is reported but not judged. */
  readonly passed: boolean | null;
}

/** The quantity, with the potential for a point on a polarization curve. */
export function expectationName(e: Expectation): string {
  if (e.potential_v === undefined) return e.quantity;
  const sign = e.potential_v >= 0 ? "+" : "";
  return `${e.quantity} at ${sign}${formatG(e.potential_v, 4)} V`;
}

/** False when the source gives no uncertainty, so there is no pass or fail. */
export function isJudged(e: Expectation): boolean {
  return e.low !== undefined && e.high !== undefined;
}

export function checkLabel(check: Check): "pass" | "FAIL" | "info" {
  return check.passed === null ? "info" : check.passed ? "pass" : "FAIL";
}

/** NaN when the printed value is zero. */
export function differencePercent(check: Check): number {
  const printed = check.expectation.printed;
  return printed === 0 ? Number.NaN : 100 * (check.calculated / printed - 1);
}

/** To one decimal place, without a sign on zero. */
export function differenceText(check: Check): string {
  const difference = differencePercent(check);
  if (Number.isNaN(difference)) return "n/a";
  const text = difference.toFixed(1);
  const zero = Number(text) === 0;
  return zero ? "+0.0%" : `${difference > 0 ? "+" : ""}${text}%`;
}

/** The published cases, checked for consistency. */
export function loadCases(cases: readonly Case[] = CASES): readonly Case[] {
  for (const c of cases) {
    if (!KINDS.includes(c.kind)) throw new Error(`${c.id}: unknown kind '${c.kind}'`);
    for (const e of c.expect) {
      if ((e.low === undefined) !== (e.high === undefined)) {
        throw new Error(`${c.id}: ${e.quantity} needs both low and high, or neither`);
      }
      if (e.low !== undefined && e.high !== undefined && !(e.low <= e.printed && e.printed <= e.high)) {
        throw new Error(`${c.id}: ${e.quantity} interval excludes the printed value`);
      }
    }
  }
  return cases;
}

/** Run every case. */
export function validate(cases: readonly Case[] = CASES): Check[] {
  const checks: Check[] = [];
  for (const c of loadCases(cases)) {
    const result = predict(c.model, c.inputs);
    const values: Record<string, number> = {
      ...result.components,
      rate_mm_per_year: result.rate_mm_per_year,
    };
    const points = c.expect.filter((e) => e.potential_v !== undefined);
    let curves: Record<string, readonly number[]> = {};
    if (points.length > 0) {
      const sweep = polarization(
        c.model,
        c.inputs,
        points.map((e) => e.potential_v as number),
      );
      if (sweep.reference_electrode !== "SHE") {
        throw new Error(`${c.id}: potentials are vs SHE, not ${sweep.reference_electrode}`);
      }
      curves = {
        ...sweep.cathodic,
        ...sweep.anodic,
        total_cathodic_a_m2: sweep.total_cathodic_a_m2,
        total_anodic_a_m2: sweep.total_anodic_a_m2,
      };
    }
    const unknown = c.expect
      .filter((e) => !((e.potential_v === undefined ? values : curves)[e.quantity] !== undefined))
      .map((e) => e.quantity);
    if (unknown.length > 0) {
      throw new Error(`${c.id}: ${c.model} has no result named ${unknown.join(", ")}`);
    }
    for (const e of c.expect) {
      const calculated =
        e.potential_v === undefined
          ? (values[e.quantity] as number)
          : ((curves[e.quantity] as readonly number[])[points.indexOf(e)] as number);
      const passed =
        e.low === undefined || e.high === undefined ? null : e.low <= calculated && calculated <= e.high;
      checks.push({ case: c, expectation: e, calculated, passed });
    }
  }
  return checks;
}

/** How far each model's corrosion rate has been validated, as a sentence. */
export function coverage(checks: readonly Check[] = validate()): Record<string, string> {
  const status: Record<string, string> = {};
  for (const model of listModels()) {
    const own = checks.filter((c) => c.case.model === model.id);
    const rates = own.filter(
      (c) => c.expectation.quantity === "rate_mm_per_year" && c.passed !== null,
    );
    if (own.some((c) => c.passed === false)) {
      status[model.id] = "FAILS a published case";
    } else if (rates.some((c) => PRIMARY_KINDS.includes(c.case.kind))) {
      status[model.id] = "Reproduces published rates from its authors or from experiments";
    } else if (rates.length > 0) {
      status[model.id] = "Matches other software, but not yet any published rate";
    } else if (own.some((c) => c.case.kind === "measured")) {
      status[model.id] =
        "Not validated, as none of the measured rates it is compared with can give a pass or fail";
    } else {
      status[model.id] = "Not validated, as there is no published rate to compare with";
    }
  }
  return status;
}

/** The report in docs/VALIDATION.md. */
export function markdownReport(checks: readonly Check[] = validate(), gaps: readonly Gap[] = GAPS): string {
  const lines = [
    "# Validation",
    "",
    "Generated by `npm run report`. Do not edit; change `src/data/validation.ts` instead.",
    "",
    "## Coverage",
    "",
    "| Model | Corrosion rate |",
    "| --- | --- |",
    ...Object.entries(coverage(checks)).map(([model, text]) => `| ${model} | ${text} |`),
    "",
    "## Published results",
    "",
    "`info` rows compare with values that have no stated uncertainty and are not judged.",
    "",
    "| Case | Kind | Quantity | Printed | corrode | Difference | Accepted | Result |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const c of checks) {
    const e = c.expectation;
    const accepted = isJudged(e) ? `${formatG(e.low as number, 8)} to ${formatG(e.high as number, 8)}` : "n/a";
    const result = c.passed === false ? "**FAIL**" : checkLabel(c);
    lines.push(
      `| ${c.case.id} | ${c.case.kind} | ${expectationName(e)} | ${formatG(e.printed, 8)} ` +
        `| ${formatG(c.calculated, 8)} | ${differenceText(c)} | ${accepted} | ${result} |`,
    );
  }
  lines.push("", "## Sources", "");
  const ids = [...new Set(checks.map((c) => c.case.id))];
  for (const id of ids) {
    const group = checks.filter((c) => c.case.id === id);
    const first = (group[0] as Check).case;
    const inputs = Object.entries(first.inputs)
      .map(([name, value]) => `${name}=${String(value)}`)
      .join(", ");
    lines.push(
      `### ${id}`,
      "",
      `${first.source}. [${first.locator}](${first.url})`,
      "",
      `Model \`${first.model}\` with \`${inputs}\`.`,
      "",
      ...group.map((c) => `- ${expectationName(c.expectation)}: ${c.expectation.basis}`),
      "",
    );
  }
  lines.push("## Gaps", "", ...gaps.map((g) => `- **${g.model}**: ${g.text}`));
  return `${lines.join("\n")}\n`;
}

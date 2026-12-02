"""Write src/data/validation.ts from pycorr's validation.toml.

    python3 scripts/validation_data.py ../pycorr/packages/pycorr/src/pycorr/data/validation.toml \
        > src/data/validation.ts

The TypeScript module is the source of truth from then on; this script only
exists to redo the conversion if pycorr's cases change.
"""

import json
import sys
import tomllib
from pathlib import Path

HEADER = '''/**
 * Published results that corrode must reproduce.
 *
 * Rules: `printed` comes from the source, never from corrode. `low`/`high` come
 * from the source's precision, with the reason in `basis`; do not widen them to
 * make a case pass. Leave out `low`/`high` when the source gives no uncertainty
 * (usually measurements): the comparison is then reported but not judged.
 *
 * kind:
 *   author          published by the model's authors
 *   worked-example  someone else's calculation with the same equations
 *   independent     another program's output
 *   measured        experimental corrosion rate
 *
 * `quantity` is rate_mm_per_year or the name of any result component. With
 * `potential_v` (V vs SHE) it is a reaction's current on a polarization curve.
 *
 * Converted from pycorr's validation.toml by scripts/validation_data.py (then "pycorr" -> "corrode").
 */

import type { Case, Gap } from "../validation.ts";

'''


def main(path: str) -> None:
    document = tomllib.loads(Path(path).read_text(encoding="utf-8"))
    # The text describes the implementation's results, which corrode reproduces.
    cases = json.dumps(document["case"], indent=2, ensure_ascii=False).replace("pycorr", "corrode")
    gaps = json.dumps(document["gap"], indent=2, ensure_ascii=False).replace("pycorr", "corrode")
    sys.stdout.write(HEADER)
    sys.stdout.write(f"export const CASES: readonly Case[] = {cases};\n\n")
    sys.stdout.write(f"export const GAPS: readonly Gap[] = {gaps};\n")


if __name__ == "__main__":
    main(sys.argv[1])

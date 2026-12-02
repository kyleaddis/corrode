# corrode

CO2 and H2S corrosion-rate models for carbon steel, in TypeScript.

| Model id | Model |
| --- | --- |
| `dewaard-1991` | De Waard, Lotz & Milliams (1991) |
| `dewaard-1995` | De Waard, Lotz & Dugstad (1995) |
| `norsok-m506` | NORSOK M-506 Rev. 2 (2005) |
| `freecorp` | FREECORP 2.0 (Ohio University ICMT, 2018), steady-state CO2 and H2S model, with polarization curves |

No runtime dependencies and no Python: it runs in the browser or in Node. It is
a port of pycorr, and its tests require pycorr's answers to within 1e-11 (most
are bit-for-bit identical).

## Install

It is not published to npm. Install it from GitHub:

```sh
npm install github:kyleaddis/corrode
```

The package is TypeScript source (no build step), so it needs a bundler that
compiles TypeScript, such as Vite or Astro. When Astro renders it on the
server, add it to `vite.ssr.noExternal`, since Node does not run TypeScript
from `node_modules`:

```js
// astro.config.mjs
export default defineConfig({ vite: { ssr: { noExternal: ["corrode"] } } });
```

## Use

```ts
import { compare, describe, polarization, predict } from "corrode";

const conditions = {
  temperature_c: 60,
  pressure_bar: 10,
  co2_mol_percent: 10,
  velocity_m_s: 4,
  diameter_m: 0.1,
};

const result = predict("freecorp", { ...conditions, h2s_mol_percent: 0.1 });
result.rate_mm_per_year; // also rate_mpy, components and warnings

compare({ ...conditions, ph: 5, wall_shear_stress_pa: 30 }); // { results, skipped }

const curves = polarization("freecorp", conditions);
curves.potentials_v, curves.cathodic, curves.anodic, curves.net_a_m2; // V vs SHE, A/m²

describe("freecorp").inputs; // name, type, label, unit, limits, recommended range, choices
```

- Inputs, results and curves use pycorr's JSON shape: snake_case names that
  carry their units (`temperature_c`, `rate_mm_per_year`, `total_cathodic_a_m2`).
- Invalid inputs throw `InputError`, whose `errors` maps each input to its
  problem. Values outside a model's recommended range still calculate, with a
  warning in the result.
- `describe(id)` is enough to build a form for any model, including whether it
  has polarization curves.
- `validate()` and `coverage()` check every model against the published
  results in `src/data/validation.ts`; `docs/VALIDATION.md` is the report.

## Develop

Needs Node 23.6 or later, which runs TypeScript directly.

```sh
npm install
npm run check        # type-check and test
npm run report       # rewrite docs/VALIDATION.md after changing src/data/validation.ts
npm run reference    # rerecord pycorr's answers (needs ../pycorr and uv)
```

`tests/reference.test.ts` compares corrode with pycorr on about 700 sets of
inputs (`scripts/reference.py` lists them), including polarization curves,
comparisons, error messages and every validation check. The recorded answers
are committed, so the tests do not need Python.

To add a model, write a `Model` in `src/models/` (its inputs with
`numberInput`, `booleanInput` and `choiceInput`, and a `calculate` function;
add `polarizationCurves` for a model built from electrode kinetics), add it to
the list in `src/registry.ts`, and add its published results to
`src/data/validation.ts`.

## License

Apache-2.0; see [LICENSE](LICENSE). Every model is written from published
papers and equations; no third-party code is included. The NORSOK M-506
coefficients follow [NeqSim](https://github.com/equinor/neqsim) (Equinor,
Apache-2.0). FREECORP is written from Ohio University's published equations,
not from FREECORP's (GPL) source code. FREECORP is a trademark of Ohio
University, which does not endorse this project.

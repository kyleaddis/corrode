"""Record pycorr's answers, for corrode's tests to match.

    npm run reference     # runs this with ../pycorr's environment

Writes JSON to stdout. Every input set is fixed (a seeded random spread plus
hand-picked edge cases), so reruns give the same file unless pycorr changes.
"""

from __future__ import annotations

import json
import math
import random
import sys
from typing import Any

import pycorr
from pycorr.validation import coverage, validate

rng = random.Random(20261201)


def short(x: float) -> float:
    """Four significant figures, to keep inputs readable."""
    return float(f"{x:.4g}")


def uniform(a: float, b: float) -> float:
    return short(rng.uniform(a, b))


def log_uniform(a: float, b: float) -> float:
    return short(10 ** rng.uniform(math.log10(a), math.log10(b)))


def maybe(probability: float, value: Any) -> Any:
    return value if rng.random() < probability else None


def run(model_id: str, inputs: dict[str, Any]) -> dict[str, Any]:
    case: dict[str, Any] = {"model": model_id, "inputs": inputs}
    try:
        case["result"] = pycorr.predict(model_id, **inputs).to_dict()
    except pycorr.InputError as error:
        case["input_errors"] = error.errors
    except ArithmeticError as error:
        case["calculation_error"] = str(error)
    return case


def drop_none(inputs: dict[str, Any]) -> dict[str, Any]:
    return {k: v for k, v in inputs.items() if v is not None}


def dewaard_1991() -> list[dict[str, Any]]:
    inputs = [
        drop_none(
            {
                "temperature_c": uniform(1, 150),
                "pressure_bar": log_uniform(0.1, 500),
                "co2_mol_percent": uniform(0.5, 100),
                "ph": maybe(0.6, uniform(3, 7.5)),
                "apply_scale": rng.random() < 0.7,
            }
        )
        for _ in range(150)
    ]
    inputs += [
        {"temperature_c": 120, "pressure_bar": 0.2, "co2_mol_percent": 100},
        {"temperature_c": 145, "pressure_bar": 300, "co2_mol_percent": 50, "ph": 5},
        {"temperature_c": 60, "pressure_bar": 1e-11, "co2_mol_percent": 10},  # no scaling T
        {"temperature_c": 20, "pressure_bar": 1, "co2_mol_percent": 100, "ph": 6.5},
        {"temperature_c": 0, "pressure_bar": 1, "co2_mol_percent": 100},
        {"temperature_c": 151, "pressure_bar": -1, "co2_mol_percent": 101},
        {"temperature_c": "hot", "pressure_bar": True, "co2_mol_percent": 50},
        {"temperature_c": 60, "co2_mol_percent": 50, "apply_scale": "yes"},
        {"temperature_c": 60, "pressure_bar": 1, "co2_mol_percent": 50, "ph": 15, "x": 1},
    ]
    return [run("dewaard-1991", i) for i in inputs]


def dewaard_1995() -> list[dict[str, Any]]:
    inputs = []
    for _ in range(150):
        steel = rng.choice(["st52", "normalised", "quenched_tempered"])
        case = {
            "temperature_c": uniform(5, 140),
            "pressure_bar": log_uniform(0.5, 100),
            "co2_mol_percent": uniform(1, 100),
            "velocity_m_s": log_uniform(0.2, 20),
            "diameter_m": uniform(0.02, 1),
            "ph": maybe(0.5, uniform(3.5, 6.5)),
            "steel": steel,
            "apply_scale": rng.random() < 0.7,
        }
        if steel == "normalised":
            case |= {"carbon_percent": uniform(0, 0.5), "chromium_percent": uniform(0, 3)}
        elif steel == "quenched_tempered":
            case |= {"chromium_percent": uniform(0, 3), "carbon_percent": maybe(0.3, 0.2)}
        else:
            case |= {"carbon_percent": maybe(0.2, 0.18), "chromium_percent": maybe(0.2, 0.08)}
        inputs.append(drop_none(case))
    base = {"temperature_c": 40, "pressure_bar": 2.5, "co2_mol_percent": 100, "velocity_m_s": 3.1}
    inputs += [
        {**base, "diameter_m": 0.1, "ph": 3.9},
        {**base, "diameter_m": 0.1, "steel": "normalised", "chromium_percent": 1},
        {**base, "diameter_m": 0.1, "steel": "quenched_tempered"},
        {**base, "diameter_m": 0.1, "steel": "duplex"},
        {**base, "diameter_m": 0, "velocity_m_s": 101},
    ]
    return [run("dewaard-1995", i) for i in inputs]


def freecorp() -> list[dict[str, Any]]:
    inputs = []
    for _ in range(150):
        h2s = maybe(0.5, log_uniform(1e-4, 20)) or 0.0
        case = {
            "temperature_c": uniform(5, 140),
            "pressure_bar": log_uniform(0.5, 100),
            "co2_mol_percent": min(uniform(0, 100), short(100 - h2s)),
            "h2s_mol_percent": h2s,
            "velocity_m_s": log_uniform(0.05, 15),
            "diameter_m": uniform(0.01, 0.5),
            "ph": maybe(0.6, uniform(3, 7)),
            "ionic_strength_molar": rng.choice([0.0, uniform(0, 2)]),
            "geometry": rng.choice(["pipe", "rotating_cylinder"]),
        }
        inputs.append(drop_none(case))
    rce = {"geometry": "rotating_cylinder", "velocity_m_s": 0.6283, "diameter_m": 0.012}
    inputs += [
        {"temperature_c": 30, "pressure_bar": 1, "co2_mol_percent": 95.8, "ph": 4,
         "ionic_strength_molar": 0.171, **rce},
        {"temperature_c": 30, "pressure_bar": 1, "co2_mol_percent": 0, "h2s_mol_percent": 1,
         "ph": 4, **rce},
        {"temperature_c": 30, "pressure_bar": 1, "co2_mol_percent": 0, "ph": 4, **rce},
        {"temperature_c": 30, "pressure_bar": 1, "co2_mol_percent": 0},  # inert gas, neutral
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 10, "h2s_mol_percent": 0.5,
         "velocity_m_s": 0.01, "diameter_m": 0.1, "ph": 5},  # laminar pipe flow
        {"temperature_c": 130, "pressure_bar": 10, "co2_mol_percent": 10, "velocity_m_s": 30,
         "diameter_m": 2, "ph": 8, "ionic_strength_molar": 2},  # recommended-range warnings
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 60, "h2s_mol_percent": 50,
         "velocity_m_s": 1, "diameter_m": 0.1},
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 10, "velocity_m_s": 1,
         "diameter_m": 0.1, "geometry": "annulus"},
    ]
    return [run("freecorp", i) for i in inputs]


def norsok() -> list[dict[str, Any]]:
    inputs = []
    for _ in range(150):
        case: dict[str, Any] = {
            "temperature_c": uniform(5, 150),
            "ph": uniform(3.5, 6.5),
            "wall_shear_stress_pa": log_uniform(0.5, 300),
        }
        if rng.random() < 0.5:
            case["co2_fugacity_bar"] = log_uniform(0.01, 20)
            if rng.random() < 0.2:
                case["pressure_bar"] = 10
        else:
            case |= {"pressure_bar": log_uniform(1, 200), "co2_mol_percent": uniform(0.5, 50)}
        inputs.append(case)
    # Every row of Table 1, at every pH bound of Table 2.
    for temperature in (5, 15, 20, 40, 60, 80, 90, 120, 150):
        for ph in (3.5, 3.8, 4.3, 4.57, 4.6, 5.0, 5.62, 6.5):
            inputs.append({"temperature_c": temperature, "ph": ph, "wall_shear_stress_pa": 19,
                           "co2_fugacity_bar": 1})
    inputs += [
        {"temperature_c": 60, "ph": 4, "wall_shear_stress_pa": 19, "pressure_bar": 40,
         "co2_mol_percent": 1},
        {"temperature_c": 60, "ph": 4, "wall_shear_stress_pa": 19, "pressure_bar": 40},
        {"temperature_c": 4, "ph": 7, "wall_shear_stress_pa": 0, "co2_fugacity_bar": 1},
    ]
    return [run("norsok-m506", i) for i in inputs]


def polarization_cases() -> list[dict[str, Any]]:
    sets = [
        {"temperature_c": 30, "pressure_bar": 1, "co2_mol_percent": 95.8, "ph": 4,
         "ionic_strength_molar": 0.171, "geometry": "rotating_cylinder", "velocity_m_s": 0.6283,
         "diameter_m": 0.012},
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 10, "velocity_m_s": 4,
         "diameter_m": 0.1, "ph": 5},
        {"temperature_c": 30, "pressure_bar": 1, "co2_mol_percent": 90, "h2s_mol_percent": 1,
         "velocity_m_s": 0.6283, "diameter_m": 0.012, "ph": 4, "geometry": "rotating_cylinder"},
        {"temperature_c": 80, "pressure_bar": 20, "co2_mol_percent": 0, "h2s_mol_percent": 5,
         "velocity_m_s": 2, "diameter_m": 0.2},
    ]
    cases = []
    for inputs in sets:
        for potentials in (None, [-0.9, -0.6, -0.45, -0.3, 0.0]):
            curves = pycorr.polarization("freecorp", potentials, **inputs)
            cases.append({"model": "freecorp", "inputs": inputs, "potentials": potentials,
                          "result": curves.to_dict()})
    return cases


def compare_cases() -> list[dict[str, Any]]:
    sets = [
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 10, "velocity_m_s": 4,
         "diameter_m": 0.1, "ph": 5, "wall_shear_stress_pa": 30},
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 10},
        {"temperature_c": 60, "pressure_bar": -1, "co2_mol_percent": 10},
        {"temperature_c": 60, "pressure_bar": 10, "co2_mol_percent": 10, "colour": "red"},
    ]
    cases = []
    for inputs in sets:
        case: dict[str, Any] = {"inputs": inputs}
        try:
            comparison = pycorr.compare(**inputs)
            case["results"] = {k: v.to_dict() for k, v in comparison.results.items()}
            case["skipped"] = comparison.skipped
        except pycorr.InputError as error:
            case["input_errors"] = error.errors
        cases.append(case)
    return cases


def main() -> None:
    checks = validate()
    document = {
        "pycorr_version": pycorr.__version__,
        "describe": {m.id: m.describe() for m in pycorr.list_models()},
        "predict": dewaard_1991() + dewaard_1995() + freecorp() + norsok(),
        "polarization": polarization_cases(),
        "compare": compare_cases(),
        "validation": {
            "checks": [
                {
                    "case": c.case.id,
                    "quantity": c.expectation.quantity,
                    "potential_v": c.expectation.potential_v,
                    "calculated": c.calculated,
                    "passed": c.passed,
                }
                for c in checks
            ],
            "coverage": coverage(checks),
        },
    }
    json.dump(document, sys.stdout, indent=1, allow_nan=False)
    sys.stdout.write("\n")


if __name__ == "__main__":
    main()

/** Number formatting that matches Python's, so messages read the same as pycorr's. */

/** Python's `format(x, ".{precision}g")`: significant digits, trailing zeros removed. */
export function formatG(x: number, precision = 6): string {
  if (Number.isNaN(x)) return "nan";
  if (!Number.isFinite(x)) return x > 0 ? "inf" : "-inf";
  if (x === 0) return Object.is(x, -0) ? "-0" : "0";
  const digits = Math.max(precision, 1);
  const [mantissa = "", exponentText = "0"] = x.toExponential(digits - 1).split("e");
  const exponent = Number(exponentText);
  if (exponent < -4 || exponent >= digits) {
    const sign = exponent < 0 ? "-" : "+";
    return `${stripZeros(mantissa)}e${sign}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  return stripZeros(x.toFixed(digits - 1 - exponent));
}

/** Python's `format(x, ",.0f")`: a whole number with thousands separators. */
export function formatThousands(x: number): string {
  const whole = x.toFixed(0);
  const negative = whole.startsWith("-");
  const digits = negative ? whole.slice(1) : whole;
  return (negative ? "-" : "") + digits.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

function stripZeros(text: string): string {
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text;
}

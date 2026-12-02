/** Unit conversions. The models take °C, bar and m/s, and give mm/year. */

export function fahrenheitToCelsius(temperatureF: number): number {
  return ((temperatureF - 32) * 5) / 9;
}

export function celsiusToKelvin(temperatureC: number): number {
  return temperatureC + 273.15;
}

const TEMPERATURE_UNITS: Record<string, (value: number) => number> = {
  c: (v) => v,
  celsius: (v) => v,
  f: fahrenheitToCelsius,
  fahrenheit: fahrenheitToCelsius,
  k: (v) => v - 273.15,
  kelvin: (v) => v - 273.15,
};

/** A temperature in °C, from °C, °F or K. */
export function temperatureToCelsius(value: number, unit: string): number {
  const convert = TEMPERATURE_UNITS[unit.toLowerCase().trim()];
  if (!convert) throw new RangeError(`Unsupported temperature unit: ${unit}`);
  return convert(value);
}

const BAR_PER_UNIT: Record<string, number> = {
  bar: 1.0,
  psi: 0.0689475729,
  kpa: 0.01,
  mpa: 10.0,
  atm: 1.01325,
};

/** An absolute pressure in bar, from bar, psi, kPa, MPa or atm. */
export function pressureToBar(value: number, unit: string): number {
  const factor = BAR_PER_UNIT[unit.toLowerCase().trim()];
  if (factor === undefined) throw new RangeError(`Unsupported pressure unit: ${unit}`);
  return value * factor;
}

/** mm/year to mils (thousandths of an inch) per year. */
export function mmPerYearToMpy(rate: number): number {
  return rate / 0.0254;
}

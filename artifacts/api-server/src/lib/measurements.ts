export function poundsToGrams(value: number | null | undefined): number | null {
  return value == null ? null : Math.round(value * 453.59237);
}

export function gramsToPounds(value: number | null | undefined): number | null {
  return value == null ? null : Number((value / 453.59237).toFixed(1));
}

export function inchesToMillimeters(value: number | null | undefined): number | null {
  return value == null ? null : Math.round(value * 25.4);
}

export function millimetersToInches(value: number | null | undefined): number | null {
  return value == null ? null : Number((value / 25.4).toFixed(1));
}

export function validCoordinatePair(
  latitude: number | null | undefined,
  longitude: number | null | undefined,
): boolean {
  return (latitude == null && longitude == null) || (latitude != null && longitude != null);
}

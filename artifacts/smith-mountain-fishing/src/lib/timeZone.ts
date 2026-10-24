export function detectTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
}

function dateParts(date: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone, calendar: "iso8601", numberingSystem: "latn",
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  }).formatToParts(date);
  return Object.fromEntries(parts.map(part => [part.type, part.value]));
}

export function localDateTimeValue(value: string | Date, timeZone: string): string {
  const p = dateParts(new Date(value), timeZone);
  return `${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}

export function localDateTimeToIso(value: string, timeZone: string, originalInstant?: string): string {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) throw new Error("Choose a valid date and time.");
  const wall = new Date(`${value}:00.000Z`);
  if (!Number.isFinite(wall.getTime()) || wall.toISOString().slice(0, 16) !== value) throw new Error("Choose a valid date and time.");
  if (originalInstant && localDateTimeValue(originalInstant, timeZone) === value) return originalInstant;
  const offsets = new Set<number>();
  // Sample either side of the date to find both offsets at a DST transition.
  for (const hours of [-36, 0, 36]) {
    const sample = new Date(wall.getTime() + hours * 3_600_000);
    const p = dateParts(sample, timeZone);
    const asUtc = new Date(`${p.year.padStart(4, "0")}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}Z`);
    offsets.add(asUtc.getTime() - sample.getTime());
  }
  const matches = [...offsets].map(offset => new Date(wall.getTime() - offset))
    .filter(candidate => localDateTimeValue(candidate, timeZone) === value)
    .sort((a, b) => a.getTime() - b.getTime());
  if (!matches.length) throw new Error("That local time does not exist because the clocks change. Choose another time.");
  // On fall-back days use the first occurrence for a newly entered time.
  // The edit form separately preserves the original instant when unchanged.
  return matches[0].toISOString();
}

export function accountDate(value: string, timeZone: string): string {
  return new Intl.DateTimeFormat("en-US", { timeZone, month: "short", day: "numeric", year: "numeric" }).format(new Date(value));
}

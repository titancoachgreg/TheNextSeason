export function canonicalTimeZone(value: string): string | null {
  if (!value || value.length > 64 || /^[+-]/.test(value)) return null;
  try {
    return new Intl.DateTimeFormat("en-US", { timeZone: value }).resolvedOptions().timeZone;
  } catch {
    return null;
  }
}

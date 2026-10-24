import { useId } from "react";
import { icon as leafletIcon } from "leaflet";
import type { SavedLocation } from "@workspace/api-client-react";

export type LocationIconName = SavedLocation["icon"];
export const locationIconChoices = [
  { value: "home", label: "Home" },
  { value: "star", label: "Common spot" },
  { value: "anchor", label: "Boat launch" },
  { value: "tent", label: "Campsite" },
  { value: "pin", label: "Other" },
] as const satisfies readonly { value: LocationIconName; label: string }[];

// Only these internal SVG paths are used; no user content is inserted into SVG.
const paths: Record<LocationIconName | "fish", string> = {
  home: '<path d="m3 10 9-7 9 7v11H3Z"/><path d="M9 21v-7h6v7"/>',
  star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9Z"/>',
  anchor: '<circle cx="12" cy="5" r="3"/><path d="M12 8v13M8 12h8M3 12v3a9 6 0 0 0 18 0v-3M3 12l-2 2M21 12l2 2"/>',
  tent: '<path d="m3 21 9-18 9 18H3ZM7 21l5-9 5 9M12 3v9"/>',
  pin: '<path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 0 1 16 0Z"/><circle cx="12" cy="10" r="3"/>',
  fish: '<path d="M6.5 12c.94-3.46 4.04-6 7.73-6 4.42 0 8 6 8 6s-3.58 6-8 6c-3.69 0-6.79-2.54-7.73-6ZM6.5 12 2 6v12Z"/><path d="M12 7c-1 2-1 8 0 10"/><circle cx="17" cy="11" r="1" fill="white" stroke="none"/>',
};
function makeIcon(kind: keyof typeof paths, color: string, className: string) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="15" fill="${color}" stroke="#fffdf7" stroke-width="2"/><g transform="translate(4 4)" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${paths[kind]}</g></svg>`;
  return leafletIcon({ iconUrl: `data:image/svg+xml;charset=UTF-8,${encodeURIComponent(svg)}`, iconSize: [34, 34], iconAnchor: [17, 17], popupAnchor: [0, -17], className });
}
export const fishMapIcon = makeIcon("fish", "#176b70", "map-fish-marker");
export const selectedFishMapIcon = makeIcon("fish", "#d28b42", "map-fish-marker map-marker-selected");
const locationMarkers = Object.fromEntries(locationIconChoices.map(choice => [choice.value, makeIcon(choice.value, "#b76543", "map-spot-marker")])) as Record<LocationIconName, ReturnType<typeof makeIcon>>;
const selectedMarkers = Object.fromEntries(locationIconChoices.map(choice => [choice.value, makeIcon(choice.value, "#d28b42", "map-spot-marker map-marker-selected")])) as typeof locationMarkers;
function normalizedIcon(value?: LocationIconName): LocationIconName {
  return locationIconChoices.find(choice => choice.value === value)?.value ?? "pin";
}
export function savedLocationMapIcon(value?: LocationIconName, selected = false) {
  return (selected ? selectedMarkers : locationMarkers)[normalizedIcon(value)];
}
export function locationIconLabel(value?: LocationIconName) {
  return locationIconChoices.find(choice => choice.value === normalizedIcon(value))!.label;
}
export function LocationIcon({ value, decorative = false }: { value?: LocationIconName; decorative?: boolean }) {
  return <img src={savedLocationMapIcon(value).options.iconUrl} alt={decorative ? "" : locationIconLabel(value)} width={28} height={28} />;
}
export function LocationIconPicker({ value, onChange, disabled }: { value: LocationIconName; onChange: (icon: LocationIconName) => void; disabled?: boolean }) {
  const name = useId();
  return <fieldset className="spot-icon-picker" disabled={disabled}><legend>Spot icon</legend><div className="spot-icon-options">
    {locationIconChoices.map(choice => <label key={choice.value} className={`spot-icon-option${choice.value === value ? " selected" : ""}`}>
      <input type="radio" name={name} value={choice.value} checked={choice.value === value} onChange={() => onChange(choice.value)} data-testid={`location-icon-${choice.value}`} />
      <LocationIcon value={choice.value} decorative/><span>{choice.label}</span>
    </label>)}
  </div></fieldset>;
}

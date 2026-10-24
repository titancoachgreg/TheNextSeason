export type SavedSpotCatch = {
  speciesId: string;
  speciesName: string;
  quantity: number;
  savedLocationId?: string | null;
  latitude: number | null;
  longitude: number | null;
};

export type SavedSpotCoordinates = {
  latitude: number;
  longitude: number;
};

export type SpotSpeciesCount = {
  speciesId: string;
  speciesName: string;
  count: number;
};

export function summarizeSpotFish(catches: SavedSpotCatch[]): SpotSpeciesCount[] {
  const species = new Map<string, SpotSpeciesCount>();
  for (const catchRecord of catches) {
    const existing = species.get(catchRecord.speciesId);
    if (existing) existing.count += catchRecord.quantity;
    else species.set(catchRecord.speciesId, {
      speciesId: catchRecord.speciesId,
      speciesName: catchRecord.speciesName,
      count: catchRecord.quantity,
    });
  }
  return [...species.values()].sort((a, b) => a.speciesName.localeCompare(b.speciesName));
}

export function getFishLoggedOnSpot(
  location: SavedSpotCoordinates & { id: string },
  catches: SavedSpotCatch[],
): SpotSpeciesCount[] {
  return summarizeSpotFish(catches.filter(catchRecord => catchRecord.savedLocationId === location.id));
}

export function getNearbyFish(
  location: SavedSpotCoordinates,
  catches: SavedSpotCatch[],
  radiusMeters: number,
): SpotSpeciesCount[] {
  return summarizeSpotFish(catches.filter(catchRecord =>
    catchRecord.savedLocationId == null &&
    catchRecord.latitude != null &&
    catchRecord.longitude != null &&
    distanceInMeters(location.latitude, location.longitude, catchRecord.latitude, catchRecord.longitude) <= radiusMeters
  ));
}

function distanceInMeters(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const radians = (degrees: number) => degrees * Math.PI / 180;
  const dLat = radians(lat2 - lat1);
  const dLng = radians(lng2 - lng1);
  const a = Math.sin(dLat / 2) ** 2 +
    Math.cos(radians(lat1)) * Math.cos(radians(lat2)) * Math.sin(dLng / 2) ** 2;
  return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

import assert from "node:assert/strict";
import test from "node:test";
import { getFishLoggedOnSpot, getNearbyFish } from "./savedSpotFish.ts";

const spot = { id: "spot-a", latitude: 37, longitude: -79 };
const catches = [
  { speciesId: "bass", speciesName: "Bass", quantity: 2, savedLocationId: "spot-a", latitude: 37, longitude: -79 },
  { speciesId: "bass", speciesName: "Bass", quantity: 3, savedLocationId: "spot-a", latitude: 37, longitude: -79 },
  { speciesId: "bass", speciesName: "Bass", quantity: 4, savedLocationId: "spot-b", latitude: 37, longitude: -79 },
  { speciesId: "bass", speciesName: "Bass", quantity: 5, savedLocationId: null, latitude: 37.0001, longitude: -79 },
  { speciesId: "crappie", speciesName: "Crappie", quantity: 2, savedLocationId: null, latitude: 37, longitude: -79 },
  { speciesId: "bass", speciesName: "Bass", quantity: 7, savedLocationId: null, latitude: 38, longitude: -79 },
  { speciesId: "catfish", speciesName: "Catfish", quantity: 1, savedLocationId: null, latitude: null, longitude: null },
];

test("explicitly linked catches are grouped into the on-this-spot total", () => {
  assert.deepEqual(getFishLoggedOnSpot(spot, catches), [
    { speciesId: "bass", speciesName: "Bass", count: 5 },
  ]);
});

test("nearby totals include only unlinked catches within the radius", () => {
  assert.deepEqual(getNearbyFish(spot, catches, 50), [
    { speciesId: "bass", speciesName: "Bass", count: 5 },
    { speciesId: "crappie", speciesName: "Crappie", count: 2 },
  ]);
});

test("a linked catch is never counted in both this spot and nearby totals", () => {
  const linked = catches.filter(catchRecord => catchRecord.savedLocationId === spot.id);
  const nearby = getNearbyFish(spot, linked, 50);
  assert.equal(getFishLoggedOnSpot(spot, linked).reduce((sum, fish) => sum + fish.count, 0), 5);
  assert.deepEqual(nearby, []);
});

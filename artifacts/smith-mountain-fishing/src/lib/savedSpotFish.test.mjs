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

test("linked and nearby summaries recalculate after catches are added, edited, split, moved, and deleted", () => {
  let records = [
    { speciesId: "bass", speciesName: "Bass", quantity: 2, savedLocationId: "spot-a", latitude: 37, longitude: -79 },
    { speciesId: "bass", speciesName: "Bass", quantity: 3, savedLocationId: null, latitude: 37.0001, longitude: -79 },
  ];
  const summaries = () => ({
    linked: getFishLoggedOnSpot(spot, records),
    nearby: getNearbyFish(spot, records, 50),
  });

  assert.deepEqual(summaries(), {
    linked: [{ speciesId: "bass", speciesName: "Bass", count: 2 }],
    nearby: [{ speciesId: "bass", speciesName: "Bass", count: 3 }],
  });

  records = [...records, {
    speciesId: "crappie", speciesName: "Crappie", quantity: 1,
    savedLocationId: "spot-a", latitude: 37, longitude: -79,
  }];
  assert.equal(summaries().linked.find(fish => fish.speciesId === "crappie")?.count, 1);

  records = records.map((record, index) => index === 0 ? { ...record, quantity: 4 } : record);
  assert.equal(summaries().linked.find(fish => fish.speciesId === "bass")?.count, 4);

  const batch = records.find(record => record.savedLocationId == null);
  records = records.filter(record => record !== batch);
  records.push(
    { ...batch, quantity: 1 },
    { ...batch, quantity: 1 },
  );
  assert.equal(summaries().nearby.find(fish => fish.speciesId === "bass")?.count, 2);

  records = records.map(record => record.savedLocationId == null
    ? { ...record, savedLocationId: "spot-a" }
    : record);
  assert.equal(summaries().linked.find(fish => fish.speciesId === "bass")?.count, 6);
  assert.deepEqual(summaries().nearby, []);

  records = records.filter(record => record.speciesName !== "Bass");
  assert.equal(summaries().linked.some(fish => fish.speciesName === "Bass"), false);
  assert.equal(summaries().nearby.some(fish => fish.speciesName === "Bass"), false);
});

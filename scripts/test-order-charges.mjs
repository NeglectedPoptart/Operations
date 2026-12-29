import assert from "node:assert/strict";
import { test } from "node:test";
import { autoCharges, autoNotes, flatTotal, fobPrice, netShares, palletsFor, truckNote } from "../src/lib/orderCharges.ts";

const types = [
  { id: "g", code: "temp_gps", name: "GPS", price: 50, cost: 0 },
  { id: "n", code: "temp_nongps", name: "Non GPS", price: 25, cost: 0 },
  { id: "b", code: "bags", name: "Bags", price: 15, cost: 10 },
  { id: "d", code: "dispatch", name: "Dispatch", price: 27.5, cost: 0 },
];
const line = (position, product, cases, perPallet, price = 20) => ({ position, product, cases, perPallet, price });
const base = { delivered: true, temp: null, bags: null, freightVendor: "Carrier", freightCost: null, types };
const by = (charges, key) => charges.find((c) => c.auto_key === key);
const perCase = (c, lines) => netShares(c, lines).map((x) => x.perCase);

test("freight goes by pallet: the iSolve example, 440 over 4 pallets of peppers", () => {
  const lines = [line(1, "Yellow", 330, 110), line(2, "Orange", 109, 110)];
  const freight = by(autoCharges({ ...base, freightCost: 440, lines }), "freight");
  assert.deepEqual(perCase(freight, lines), [1, 1.0092]);
});

test("one order, different pallet counts: 3500 over 10 pallets", () => {
  const lines = [line(1, "Broccoli", 336, 56), line(2, "Bells", 400, 100)];
  const freight = by(autoCharges({ ...base, freightCost: 3500, lines }), "freight");
  assert.equal(palletsFor(lines), 10);
  assert.deepEqual(perCase(freight, lines), [6.25, 3.5]);
});

test("three orders on a truck share freight by pallet, recorder and dispatch evenly, and it adds back to the total", () => {
  const orders = [[line(1, "Broccoli", 168, 56)], [line(1, "Bells", 550, 110)], [line(1, "Celery", 64, 32)]];
  let total = 0;
  for (const lines of orders) {
    const truck = { orders: 3, otherPallets: 10 - palletsFor(lines), last: lines[0].product === "Celery" };
    const charges = autoCharges({ ...base, temp: "gps", freightCost: 3500, lines, truck });
    total += by(charges, "freight").price;
    assert.equal(perCase(by(charges, "freight"), lines)[0], Math.round((350 / lines[0].perPallet) * 10000) / 10000);
    assert.equal(by(charges, "temp").price, 16.6667);
    assert.equal(by(charges, "dispatch").price, 9.1667);
    assert.equal(autoNotes("gps", null, lines, truck).length, truck.last ? 1 : 0);
  }
  assert.equal(total, 3500);
});

test("the truck note says who it loads with and who is in the nose", () => {
  const members = [{ orderNumber: "A", drop: 1 }, { orderNumber: "B", drop: 2 }];
  assert.equal(truckNote(members, "A").text, "Loading with B - this order drops 1st (B IN THE NOSE)");
  assert.equal(truckNote(members, "B").text, "Loading with A - this order drops 2nd (THIS ORDER IN THE NOSE)");
});

test("delivered orders always carry dispatch; FOB orders don't", () => {
  const lines = [line(1, "Bells", 110, 110, 30)];
  assert.equal(by(autoCharges({ ...base, lines }), "dispatch").price, 27.5);
  assert.equal(fobPrice(lines[0], autoCharges({ ...base, lines }), lines), 29.75);
  assert.equal(by(autoCharges({ ...base, delivered: false, lines }), "dispatch"), undefined);
});

test("bags: flat on FOB; on delivered, cost over the bagged cases only", () => {
  const lines = [line(1, "Broccoli", 280, 56), line(2, "Bells", 330, 110, 30)];
  const bags = { lines: [2], pallets: null, vendor: "Envision" };
  const [fob] = autoCharges({ ...base, delivered: false, bags, lines });
  assert.deepEqual([fob.method, fob.qty, fob.price, fob.cost, flatTotal([fob])], ["flat", 3, 15, 10, 45]);
  assert.deepEqual(perCase(by(autoCharges({ ...base, bags, lines }), "bags"), lines), [0.0909]);
});

import assert from "node:assert/strict";
import { test } from "node:test";
import { autoCharges, flatTotal, fobPrice, netPerCase, palletsFor } from "../src/lib/orderCharges.ts";

const types = [
  { id: "g", code: "temp_gps", name: "GPS", price: 50, cost: 0 },
  { id: "n", code: "temp_nongps", name: "Non GPS", price: 25, cost: 0 },
  { id: "b", code: "bags", name: "Bags", price: 15, cost: 10 },
];
const net = (price) => ({ method: "net", qty: 1, price, applies_to: null });

test("the sample order: 22.50 delivered less its net charges is 19.3107 FOB", () => {
  const lines = [{ position: 1, product: "Celery", cases: 769, price: 22.5, perPallet: 31 }];
  const charges = [net(2250), net(150.03), net(27.53), net(25)];
  assert.equal(netPerCase(charges[0], lines), 2.9259);
  assert.equal(fobPrice(lines[0], charges, lines), 19.3107);
});

const two = [
  { position: 1, product: "Broccoli", cases: 280, price: 20, perPallet: 56 },
  { position: 2, product: "Bells", cases: 330, price: 30, perPallet: 110 },
];

test("bags on an FOB order: 3 pallets at 15, paying 10", () => {
  const [c] = autoCharges({ delivered: false, temp: null, bags: { lines: [2], pallets: null, vendor: "Envision" }, freightVendor: "", freightCost: null, lines: two, types });
  assert.equal(palletsFor([two[1]]), 3);
  assert.deepEqual([c.method, c.qty, c.price, c.cost, flatTotal([c])], ["flat", 3, 15, 10, 45]);
});

test("bags on a delivered order: 30 over 330 cases, only on the bagged line", () => {
  const [c] = autoCharges({ delivered: true, temp: null, bags: { lines: [2], pallets: null, vendor: "Envision" }, freightVendor: "", freightCost: null, lines: two, types });
  assert.equal(netPerCase(c, two), 0.0909);
  assert.equal(fobPrice(two[1], [c], two), 29.9091);
  assert.equal(fobPrice(two[0], [c], two), 20);
});

test("temp recorder: flat on FOB, out of the price on delivered", () => {
  const base = { bags: null, freightVendor: "", freightCost: null, lines: two, types };
  assert.equal(autoCharges({ ...base, delivered: false, temp: "gps" })[0].price, 50);
  const [c] = autoCharges({ ...base, delivered: true, temp: "nongps" });
  assert.deepEqual([c.method, netPerCase(c, two)], ["net", 0.041]);
});

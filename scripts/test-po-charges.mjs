import assert from "node:assert/strict";
import { test } from "node:test";
import { inAndOut, nextNumber, poCost } from "../src/lib/orderCharges.ts";

const lines = [
  { position: 1, product: "Bells", cases: 330, perPallet: 110, price: 10 },
  { position: 2, product: "Broccoli", cases: 112, perPallet: 56, price: 12 },
];
const types = [{ id: "io", code: "inout", name: "In and Out" }];
const houses = [{ id: "e", name: "Envision" }];
const prices = [{ warehouse_id: "e", charge_type_id: "io", cost: 16.5 }];

test("in and out: 16.50 a pallet, spread over each product's cases", () => {
  const charge = inAndOut("Envision", 5, types, houses, prices);
  assert.deepEqual([charge.qty, charge.rate], [5, 16.5]);
  assert.deepEqual(poCost(lines, [charge]).map((x) => x.added), [0.15, 0.2946]);
  assert.deepEqual(poCost(lines, [charge]).map((x) => x.costPrice), [10.15, 12.2946]);
  assert.equal(inAndOut("Somewhere else", 5, types, houses, prices), null);
});

test("local freight is split by pallet like sales freight, on top of the other charges", () => {
  const freight = { charge_type_id: null, name: "Local Freight", vendor: "X", qty: 1, rate: 500, auto_key: null };
  const [bells, broc] = poCost(lines, [freight]);
  assert.deepEqual([bells.added, broc.added], [0.9091, 1.7857]);
});

test("numbers start where asked and keep going up", () => {
  assert.equal(nextNumber(["SO-1001", "0036580"], 36640), "36640");
  assert.equal(nextNumber(["36640", "36655", "test"], 36640), "36656");
  assert.equal(nextNumber([], 16230), "16230");
});

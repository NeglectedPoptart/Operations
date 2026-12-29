// Run: npm run test:intercompany
import test from "node:test";
import assert from "node:assert/strict";
import { breakdownText, calculateIntercompany, money, parseCases, parseMoney, unitMoney } from "../src/lib/intercompany.ts";

const run = (price, cost, cases) => calculateIntercompany(parseMoney(price).value, parseMoney(cost).value, parseCases(cases).value);

test("profitable (the spec's scenario)", () => {
  const r = run("13.25", "9.50", "1,344");
  assert.equal(unitMoney(r.combinedPerCase), "$3.75");
  assert.equal(unitMoney(r.hbiPerCase), "$2.25");
  assert.equal(unitMoney(r.hbwPerCase), "$1.50");
  assert.equal(unitMoney(r.intercompanyPrice), "$11.75");
  assert.equal(money(r.totalProductCost), "$12,768.00");
  assert.equal(money(r.intercompanyInvoice), "$15,792.00");
  assert.equal(money(r.customerInvoice), "$17,808.00");
  assert.equal(money(r.hbiProfit), "$3,024.00");
  assert.equal(money(r.hbwProfit), "$2,016.00");
  assert.equal(money(r.combinedProfit), "$5,040.00");
  assert.equal(r.marginPercent.toFixed(2), "28.30");
  assert.equal(r.adjustment, 0);
  assert.equal(r.isLoss, false);
  assert.match(breakdownText(r), /Intercompany price: \$11\.7500\/CS/);
});

test("break-even", () => {
  const r = run("9.50", "9.50", "100");
  assert.equal(r.combinedProfit, 0);
  assert.equal(unitMoney(r.intercompanyPrice), "$9.50");
  assert.equal(r.isLoss, false);
});

test("loss is split 60/40", () => {
  const r = run("8", "10", "100");
  assert.equal(money(r.hbiProfit), "-$120.00");
  assert.equal(money(r.hbwProfit), "-$80.00");
  assert.equal(unitMoney(r.intercompanyPrice), "$8.80");
  assert.equal(r.isLoss, true);
});

test("fraction of a cent: nothing is lost", () => {
  const r = run("13.27", "9.50", "1,344");
  assert.equal(unitMoney(r.intercompanyPrice), "$11.7620");
  assert.equal(unitMoney(r.roundedPrice), "$11.76");
  assert.equal(r.roundedInvoice + r.adjustment, r.intercompanyInvoice);
  assert.equal(money(r.adjustment), "$2.69");
  assert.equal(r.hbiProfit + r.hbwProfit, r.combinedProfit);
});

test("zero customer price has no margin", () => {
  assert.equal(run("0", "1", "1").marginPercent, null);
});

test("invalid input", () => {
  for (const bad of ["", "-1", "abc", "1.2345", "1e5", "200000"]) assert.equal(parseMoney(bad).ok, false, bad);
  for (const bad of ["", "0", "-5", "1.5", "x", "2000000"]) assert.equal(parseCases(bad).ok, false, bad);
  assert.throws(() => calculateIntercompany(-1, 0, 1));
  assert.throws(() => calculateIntercompany(1, 1, 1.5));
});

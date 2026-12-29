"use client";

import { useState } from "react";
import {
  breakdownText,
  calculateIntercompany,
  hasFractionOfCent,
  HBI_PERCENT,
  HBW_PERCENT,
  money,
  parseCases,
  parseMoney,
  unitMoney,
  type IntercompanyResult,
  type ParsedInput,
} from "@/lib/intercompany";

const card = "rounded-lg border border-black/10 p-4 dark:border-white/10";
const tone = (units: number) => (units > 0 ? "text-green-600 dark:text-green-400" : units < 0 ? "text-red-600" : "");

function Field({ label, value, onChange, parsed, prefix, inputMode }: { label: string; value: string; onChange: (v: string) => void; parsed: ParsedInput; prefix?: string; inputMode: "decimal" | "numeric" }) {
  const error = value.trim() !== "" && !parsed.ok ? parsed.error : null;
  return (
    <label className="block text-xs font-medium text-black/60 dark:text-white/60">
      {label}
      <span className={`mt-1 flex items-center rounded-md border bg-white px-2 text-black ${error ? "border-red-500" : "border-gray-300"}`}>
        {prefix && <span className="pr-1 text-black/50">{prefix}</span>}
        <input value={value} onChange={(e) => onChange(e.target.value)} inputMode={inputMode} autoComplete="off" className="w-full bg-transparent py-2 text-lg font-semibold outline-none" />
      </span>
      {error && <span className="mt-0.5 block text-red-600">{error}</span>}
    </label>
  );
}

function Row({ label, value, className = "" }: { label: string; value: string; className?: string }) {
  return (
    <div className="flex items-baseline justify-between gap-3 border-t border-black/10 py-1.5 text-sm first:border-t-0 dark:border-white/10">
      <dt className="text-black/60 dark:text-white/60">{label}</dt>
      <dd className={`font-semibold tabular-nums ${className}`}>{value}</dd>
    </div>
  );
}

export default function CalculatorClient() {
  const [price, setPrice] = useState("");
  const [cost, setCost] = useState("");
  const [cases, setCases] = useState("");
  const [copied, setCopied] = useState<string | null>(null);

  const p = parseMoney(price);
  const c = parseMoney(cost);
  const q = parseCases(cases);
  const r: IntercompanyResult | null = p.ok && c.ok && q.ok ? calculateIntercompany(p.value, c.value, q.value) : null;

  async function copy() {
    if (!r) return;
    try {
      await navigator.clipboard.writeText(breakdownText(r));
      setCopied("Copied.");
    } catch {
      setCopied("Couldn't copy - your browser blocked the clipboard.");
    }
    setTimeout(() => setCopied(null), 3000);
  }

  function reset() {
    setPrice("");
    setCost("");
    setCases("");
    setCopied(null);
  }

  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <div>
        <h1 className="text-2xl font-bold">Intercompany Profit Calculator</h1>
        <p className="text-sm text-black/50 dark:text-white/50">
          Harvest Best Inc. / Harvest Best West — {HBI_PERCENT}/{HBW_PERCENT} Profit Distribution
        </p>
      </div>

      <section className={card}>
        <h2 className="mb-2 text-sm font-bold">Transaction Details</h2>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="HBW Customer Sales Price ($/CS)" value={price} onChange={setPrice} parsed={p} prefix="$" inputMode="decimal" />
          <Field label="HBI Final Product Cost ($/CS)" value={cost} onChange={setCost} parsed={c} prefix="$" inputMode="decimal" />
          <Field label="Total Cases" value={cases} onChange={setCases} parsed={q} inputMode="numeric" />
        </div>
      </section>

      {!r ? (
        <p className={`${card} text-center text-sm text-black/50 dark:text-white/50`}>Enter the sales price, product cost and case count to see the price.</p>
      ) : (
        <>
          {r.isLoss && (
            <p role="alert" className="rounded-lg border border-red-600 bg-red-600/10 p-3 text-sm font-semibold text-red-600">
              This transaction is a loss: the product cost is higher than the sales price. The loss is split {HBI_PERCENT}/{HBW_PERCENT} the same way.
            </p>
          )}

          <section className="rounded-xl border-2 border-green-600 bg-green-600/10 p-5 text-center">
            <h2 className="text-sm font-bold uppercase tracking-wide">Final Intercompany Price</h2>
            <p className="mt-1 text-5xl font-extrabold tabular-nums">
              {unitMoney(r.intercompanyPrice)}
              <span className="text-lg font-semibold">/CS</span>
            </p>
            <p className="mt-1 text-lg font-semibold tabular-nums">Total intercompany invoice: {money(r.intercompanyInvoice)}</p>
            <p className="mt-2 text-xs text-black/60 dark:text-white/60">This price must match HBI&apos;s sales price and HBW&apos;s purchase price in iSolve.</p>
            {hasFractionOfCent(r.intercompanyPrice) && (
              <div className="mx-auto mt-3 max-w-md rounded-md border border-amber-500 bg-amber-500/10 p-3 text-left text-sm">
                <p className="font-semibold">If iSolve only takes 2 decimals:</p>
                <dl>
                  <Row label="Enter price" value={`${money(r.roundedPrice)}/CS`} />
                  <Row label="That invoices" value={money(r.roundedInvoice)} />
                  <Row label={r.adjustment >= 0 ? "Then bill HBW an extra" : "Then credit HBW"} value={unitMoney(Math.abs(r.adjustment))} />
                  <Row label="Exact invoice" value={unitMoney(r.intercompanyInvoice)} />
                </dl>
              </div>
            )}
          </section>

          <section>
            <h2 className="mb-2 text-sm font-bold">iSolve Pricing Entries</h2>
            <div className="grid gap-3 md:grid-cols-2">
              <div className={card}>
                <h3 className="mb-1 font-bold">Harvest Best Inc. — {HBI_PERCENT}%</h3>
                <dl>
                  <Row label="Purchase Cost Per Case" value={unitMoney(r.productCost)} />
                  <Row label="Sales Price to HBW Per Case" value={unitMoney(r.intercompanyPrice)} />
                  <Row label="Total Product Cost" value={money(r.totalProductCost)} />
                  <Row label="Total Intercompany Sales" value={money(r.intercompanyInvoice)} />
                  <Row label="Profit Per Case" value={unitMoney(r.hbiPerCase)} className={tone(r.hbiPerCase)} />
                  <Row label="Total HBI Profit" value={money(r.hbiProfit)} className={`text-base ${tone(r.hbiProfit)}`} />
                </dl>
              </div>
              <div className={card}>
                <h3 className="mb-1 font-bold">Harvest Best West — {HBW_PERCENT}%</h3>
                <dl>
                  <Row label="Purchase Price from HBI Per Case" value={unitMoney(r.intercompanyPrice)} />
                  <Row label="Sales Price to Customer Per Case" value={unitMoney(r.customerPrice)} />
                  <Row label="Total Intercompany Purchase" value={money(r.intercompanyInvoice)} />
                  <Row label="Total Customer Sales" value={money(r.customerInvoice)} />
                  <Row label="Profit Per Case" value={unitMoney(r.hbwPerCase)} className={tone(r.hbwPerCase)} />
                  <Row label="Total HBW Profit" value={money(r.hbwProfit)} className={`text-base ${tone(r.hbwProfit)}`} />
                </dl>
              </div>
            </div>
          </section>

          <section className={card}>
            <h2 className="mb-1 text-sm font-bold">Combined Transaction Summary</h2>
            <dl>
              <Row label="Total Cases" value={r.cases.toLocaleString("en-US")} />
              <Row label="Total Customer Invoice" value={money(r.customerInvoice)} />
              <Row label="Total Product Cost" value={money(r.totalProductCost)} />
              <Row label="Combined Profit Per Case" value={unitMoney(r.combinedPerCase)} className={tone(r.combinedPerCase)} />
              <Row label="Total Combined Profit" value={money(r.combinedProfit)} className={tone(r.combinedProfit)} />
              <Row label="Combined Profit Margin" value={r.marginPercent === null ? "—" : `${r.marginPercent.toFixed(2)}%`} className={tone(r.combinedProfit)} />
            </dl>
            <div className="mt-3 flex h-7 overflow-hidden rounded-md text-xs font-bold text-white" role="img" aria-label={`HBI ${HBI_PERCENT}%, HBW ${HBW_PERCENT}%`}>
              <span className="flex items-center justify-center bg-green-600" style={{ width: `${HBI_PERCENT}%` }}>
                HBI {HBI_PERCENT}%
              </span>
              <span className="flex items-center justify-center bg-blue-600" style={{ width: `${HBW_PERCENT}%` }}>
                HBW {HBW_PERCENT}%
              </span>
            </div>
            <div className="mt-1 flex text-sm font-semibold tabular-nums">
              <span className={`text-center ${tone(r.hbiProfit)}`} style={{ width: `${HBI_PERCENT}%` }}>
                {money(r.hbiProfit)}
              </span>
              <span className={`text-center ${tone(r.hbwProfit)}`} style={{ width: `${HBW_PERCENT}%` }}>
                {money(r.hbwProfit)}
              </span>
            </div>
          </section>
        </>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <button onClick={() => void copy()} disabled={!r} className="rounded-md bg-green-600 px-4 py-2 text-sm font-semibold text-white hover:bg-green-700 disabled:opacity-50">
          Copy Accounting Breakdown
        </button>
        <button onClick={reset} className="rounded-md border border-black/20 px-4 py-2 text-sm font-medium hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10">
          Reset Calculator
        </button>
        {copied && <span role="status" className="text-sm">{copied}</span>}
      </div>
    </div>
  );
}

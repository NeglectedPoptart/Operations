import FreightCalculatorClient from "./FreightCalculatorClient";
import WeightCalculatorClient from "../weight-calculator/WeightCalculatorClient";

// "Logistics Calculators": the freight calculator with the weight calculator below it. The route keeps its old name so
// role access and saved shortcuts still work.
export default function LogisticsCalculatorsPage() {
  return (
    <div className="space-y-8">
      <h1 className="text-2xl font-bold">Logistics Calculators</h1>
      <FreightCalculatorClient />
      <hr className="border-black/10 dark:border-white/10" />
      <WeightCalculatorClient />
    </div>
  );
}

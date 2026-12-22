import { redirect } from "next/navigation";

// The weight calculator now sits below the freight calculator on Logistics Calculators.
export default function WeightCalculatorPage() {
  redirect("/logistics/freight-calculator");
}

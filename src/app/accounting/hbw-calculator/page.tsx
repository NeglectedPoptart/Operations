import CalculatorClient from "./CalculatorClient";

export const metadata = { title: "HBW Calculator" };

// A stand-alone calculator: nothing is read from or written to the database. Access follows the Accounting menu.
export default function HbwCalculatorPage() {
  return <CalculatorClient />;
}

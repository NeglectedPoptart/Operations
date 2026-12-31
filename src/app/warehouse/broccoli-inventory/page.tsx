import BroccoliInventoryClient from "./BroccoliInventoryClient";

export const dynamic = "force-dynamic";

// The page brings itself up to date from Cold Inventory and Mexico Arrivals as it opens (see syncBroccoli).
export default function BroccoliInventoryPage() {
  return <BroccoliInventoryClient />;
}

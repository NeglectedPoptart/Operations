import { redirect } from "next/navigation";

// Retired: purchase orders are entered and edited on Inventory and Inbounds/Outbounds.
export default function InboundsPage() {
  redirect("/shipping-receiving/inventory");
}

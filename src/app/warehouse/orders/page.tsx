import { redirect } from "next/navigation";

// The Warehouse orders list was retired (the orders list now lives under Supreme). Old links go home.
export default function OrdersPage() {
  redirect("/");
}

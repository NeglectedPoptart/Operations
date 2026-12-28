import { redirect } from "next/navigation";

// Moved to Warehouse > In/Out List.
export default function OldInboundListPage() {
  redirect("/warehouse/in-out-list");
}

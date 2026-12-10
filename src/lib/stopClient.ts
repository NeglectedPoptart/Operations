// The name to show for a drop. A drop sold to HBW (our sister company) is delivered to HBW's customer, so
// that name is what dispatch, the carrier and our own screens show - but invoicing still goes to HBW
// (client_name is left as HBW).
export function stopClient(s: { client_name?: string | null; deliver_to?: string | null } | null | undefined): string {
  return (s?.deliver_to ?? "").trim() || (s?.client_name ?? "").trim();
}

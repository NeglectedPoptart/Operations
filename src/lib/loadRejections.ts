// A rejection recorded on a load (migration 181): a customer turned down all or part of a drop and the freight was
// sent on to someone else as a new drop.
export interface LoadRejection {
  id: string;
  load_id: string;
  stop_id: string | null;
  redelivery_stop_id: string | null;
  rejected_customer: string | null;
  rejected_order: string | null;
  what: string | null;
  reason: string | null;
  rejected_on: string;
  redelivery_customer: string | null;
  redelivery_order: string | null;
  created_by: string | null;
  created_at: string;
  // Filled in by the List page: the redelivery drop has a Delivery BOL attached.
  has_bol?: boolean;
}

export type AgentKey = "load_eta" | "buyers_list" | "orders_pending" | "customer_eta" | "delivered_sheets" | "carrier_rates" | "freight_statements" | "repack_requests" | "fob_campaign" | "statement_requests" | "pod_requests";
export type AgentMode = "approve" | "auto";

export interface Agent {
  id: string;
  key: AgentKey;
  name: string;
  description: string | null;
  enabled: boolean;
  mode: AgentMode;
  interval_hours: number;
  active_start_hour: number;
  active_end_hour: number;
  config: {
    recipients?: string[];
    // Everyone with one of these HOPS roles (role keys, e.g. "operations") is
    // also sent to, on top of any recipients listed by email.
    recipient_roles?: string[];
    // orders_pending: only orders carrying one of these Orders-legend labels
    // (ids; "none" = orders with no label) go in the email. Unset = all.
    order_labels?: string[];
    days_ahead?: number;
    // false = notify-only: emails still go out, but replies are never read
    // or applied (no Claude needed). Unset means true.
    read_replies?: boolean;
    // Apply confident replies to HOPS without waiting in Review, even while
    // outgoing emails still wait for approval. Unset means follow the
    // agent's mode (auto sends and auto applies; approve reviews everything).
    auto_apply_replies?: boolean;
    // Where replies should go instead of the HOP@ mailbox, e.g. the person
    // who'll act on them. Most useful with read_replies off.
    reply_to?: string[];
    // load_eta: fixed daily send times ("HH:MM", APP_TIMEZONE) and the hard
    // window nothing is sent outside of.
    // customer_eta: also send as soon as a carrier's ETA reply is applied (inside the window),
    // not only at the fixed times. Unset means yes.
    on_carrier_reply?: boolean;
    send_times?: string[];
    // customer_eta: email the customer "delivered" with the POD attached (unset = yes), and the moment
    // that started - only PODs added after it trigger one (set by migration 173).
    delivered_emails?: boolean;
    delivered_from?: string;
    // delivered_sheets: which Delivered sheets to send (houston, dallas, east-coast; unset = all three), and a
    // test address: when set, the sheets go ONLY there (subject starts with [TEST]) and never to customers.
    lanes?: string[];
    test_to?: string[];
    // fob_campaign: only contacts carrying one of these Email Campaigns tags get the FOB sheet (empty = every subscribed contact).
    audience_tags?: string[];
    // carrier_rates: how often (minutes) a carrier who hasn't updated their rates is emailed again.
    repeat_minutes?: number;
    window_start?: string;
    window_end?: string;
  };
  last_run_at: string | null;
  created_at: string;
}

export type ThreadStatus = "draft" | "sent" | "replied" | "no_reply" | "discarded" | "failed";

export interface AgentThread {
  id: string;
  agent_id: string;
  tag: string;
  record_ids: string[];
  status: ThreadStatus;
  to_emails: string[];
  // Only present once migration 160 is run; used by the customer emails.
  cc_emails?: string[];
  // Only present once migration 173 is run: files attached when the thread is sent (customer delivered emails).
  attachment_paths?: { name: string; path: string; contentType: string }[];
  subject: string;
  body: string;
  graph_message_id: string | null;
  conversation_id: string | null;
  error: string | null;
  sent_at: string | null;
  last_reply_at: string | null;
  created_at: string;
}

export interface ProposedLoadUpdate {
  load_id: string;
  load_number: number;
  eta_note: string | null;
  append_note: string | null;
  ready_to_load: boolean | null;
  new_status: "on_the_road" | "complete" | null;
  // Carrier says this load has been delivered. Without a verified POD it
  // only raises the Pending POD flag; the load stays On the Road.
  delivered: boolean | null;
  // The carrier says the truck is on site / checked in / on the door at a drop (migration 217), and which numbered drop
  // when the load has several.
  on_site?: boolean | null;
  on_site_drop?: number | null;
  confident: boolean;
}

// What the Buyers List agent proposes for one line of the list. Stored in
// agent_replies.proposed (the same jsonb column the load updates use).
export interface ProposedBuyerUpdate {
  item_id: string;
  item_number: number;
  // Short status from the buyer, appended to the line's notes.
  note: string | null;
  // New quantity still needed, only when the buyer gives one.
  qty_needed: number | null;
  // The buyer says this line is already bought - the line is removed.
  purchased: boolean | null;
  confident: boolean;
}

// What the Orders follow-up agent proposes for one numbered order (stored in
// agent_replies.proposed like the other agents' updates).
export interface ProposedOrderUpdate {
  order_id: string;
  order_number: number;
  // Short status, appended to the order's notes.
  note: string | null;
  // The reply says this order has shipped - it is greyed out.
  shipped: boolean | null;
  // The reply says this order is going out tomorrow instead.
  move_to_tomorrow: boolean | null;
  confident: boolean;
}

// A file the carrier attached to a reply, stored in the load-documents
// bucket, and Claude's verdict on whether it is a signed POD.
export interface ReplyAttachment {
  file_name: string;
  storage_path: string;
  content_type: string;
  size_bytes: number;
  is_pod: boolean;
  // Which numbered load the POD is for (index into the thread's loads).
  load_number: number | null;
  load_id: string | null;
  // Which drop of a multi-drop load the POD is for (the stop's id) - null when it covers the whole load or the drop wasn't clear.
  stop_id?: string | null;
  confident: boolean;
  note: string | null;
}

export type ReplyStatus = "pending_review" | "applied" | "auto_applied" | "dismissed" | "no_update";

export interface AgentReply {
  id: string;
  thread_id: string;
  graph_message_id: string;
  from_email: string | null;
  received_at: string | null;
  body_text: string | null;
  summary: string | null;
  proposed: ProposedLoadUpdate[];
  attachments: ReplyAttachment[];
  status: ReplyStatus;
  error: string | null;
  applied_at: string | null;
  created_at: string;
}

export interface AgentEvent {
  id: string;
  agent_id: string | null;
  thread_id: string | null;
  kind: string;
  message: string;
  created_at: string;
}

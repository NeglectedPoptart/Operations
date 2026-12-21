import { paceSend } from "./pace";
// Microsoft Graph (Outlook / Microsoft 365) access for the HOPS Agents
// shared mailbox. App-only auth (client credentials) against an Entra ID
// app registration with Mail.Send + Mail.ReadWrite application permissions,
// ideally scoped to just the agent mailbox with an Exchange
// ApplicationAccessPolicy. Plain fetch - two endpoints don't justify the
// Graph SDK.

const GRAPH = "https://graph.microsoft.com/v1.0";

export function graphConfigured(): boolean {
  return Boolean(
    process.env.MS_TENANT_ID && process.env.MS_CLIENT_ID && process.env.MS_CLIENT_SECRET && process.env.HOPS_AGENT_MAILBOX,
  );
}

export function agentMailbox(): string {
  const mailbox = process.env.HOPS_AGENT_MAILBOX;
  if (!mailbox) throw new Error("HOPS_AGENT_MAILBOX is not set.");
  return mailbox;
}

let cachedToken: { value: string; expiresAt: number } | null = null;

async function accessToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) return cachedToken.value;
  if (!graphConfigured()) throw new Error("Outlook connection isn't set up (MS_TENANT_ID / MS_CLIENT_ID / MS_CLIENT_SECRET).");

  const res = await fetch(`https://login.microsoftonline.com/${process.env.MS_TENANT_ID}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      client_id: process.env.MS_CLIENT_ID!,
      client_secret: process.env.MS_CLIENT_SECRET!,
      scope: "https://graph.microsoft.com/.default",
      grant_type: "client_credentials",
    }),
  });
  if (!res.ok) throw new Error(`Microsoft sign-in failed (${res.status}): ${await res.text()}`);
  const json = (await res.json()) as { access_token: string; expires_in: number };
  cachedToken = { value: json.access_token, expiresAt: Date.now() + json.expires_in * 1000 };
  return cachedToken.value;
}

async function graph(path: string, init: RequestInit = {}): Promise<Response> {
  const token = await accessToken();
  const res = await fetch(`${GRAPH}${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      Prefer: 'outlook.body-content-type="text"',
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) throw new Error(`Outlook request failed (${res.status}): ${await res.text()}`);
  return res;
}

// A read-only Graph lookup (the company directory, for the email signature sync).
export async function graphJson<T>(path: string): Promise<T> {
  return (await graph(path)).json() as Promise<T>;
}

// Created as a draft first (rather than a single sendMail call) because
// that's the only way Graph hands back the conversationId replies will
// carry - the key used to match a reply back to its thread.
export interface EmailAttachment {
  name: string;
  contentType: string;
  data: Uint8Array;
  // Set to show the file inside the message body (<img src="cid:...">) instead of as a download.
  contentId?: string;
}

// Small files go in one request; bigger ones (a report with 30 photos can be
// several MB) use Graph's upload session, sent in chunks.
const INLINE_ATTACHMENT_LIMIT = 3 * 1024 * 1024;
const UPLOAD_CHUNK = 320 * 1024 * 10; // Graph wants multiples of 320 KiB

async function addAttachment(mailbox: string, messageId: string, file: EmailAttachment): Promise<void> {
  if (file.data.length <= INLINE_ATTACHMENT_LIMIT) {
    await graph(`/users/${mailbox}/messages/${messageId}/attachments`, {
      method: "POST",
      body: JSON.stringify({
        "@odata.type": "#microsoft.graph.fileAttachment",
        name: file.name,
        contentType: file.contentType,
        ...(file.contentId ? { isInline: true, contentId: file.contentId } : {}),
        contentBytes: Buffer.from(file.data).toString("base64"),
      }),
    });
    return;
  }

  const sessionRes = await graph(`/users/${mailbox}/messages/${messageId}/attachments/createUploadSession`, {
    method: "POST",
    body: JSON.stringify({ AttachmentItem: { attachmentType: "file", name: file.name, size: file.data.length, contentType: file.contentType, ...(file.contentId ? { isInline: true, contentId: file.contentId } : {}) } }),
  });
  const { uploadUrl } = (await sessionRes.json()) as { uploadUrl: string };
  for (let start = 0; start < file.data.length; start += UPLOAD_CHUNK) {
    const end = Math.min(start + UPLOAD_CHUNK, file.data.length);
    // The upload URL is pre-authorised - no bearer token on these requests.
    const res = await fetch(uploadUrl, {
      method: "PUT",
      headers: {
        "Content-Length": String(end - start),
        "Content-Range": `bytes ${start}-${end - 1}/${file.data.length}`,
      },
      body: Buffer.from(file.data.subarray(start, end)),
    });
    if (!res.ok) throw new Error(`Attachment upload failed (${res.status}): ${await res.text()}`);
  }
}

export async function sendEmail(input: {
  to: string[];
  cc?: string[];
  bcc?: string[];
  replyTo?: string[];
  subject: string;
  body: string;
  // When given, the message is HTML (body is then only the plain-text fallback and is not sent).
  html?: string;
  attachments?: EmailAttachment[];
}): Promise<{ messageId: string; conversationId: string }> {
  await paceSend(); // never in bursts: see pace.ts
  const mailbox = encodeURIComponent(agentMailbox());
  const draftRes = await graph(`/users/${mailbox}/messages`, {
    method: "POST",
    body: JSON.stringify({
      subject: input.subject,
      body: input.html ? { contentType: "HTML", content: input.html } : { contentType: "Text", content: input.body },
      toRecipients: input.to.map((address) => ({ emailAddress: { address } })),
      ...(input.cc?.length ? { ccRecipients: input.cc.map((address) => ({ emailAddress: { address } })) } : {}),
      ...(input.bcc?.length ? { bccRecipients: input.bcc.map((address) => ({ emailAddress: { address } })) } : {}),
      ...(input.replyTo?.length ? { replyTo: input.replyTo.map((address) => ({ emailAddress: { address } })) } : {}),
    }),
  });
  const draft = (await draftRes.json()) as { id: string; conversationId: string };
  for (const file of input.attachments ?? []) await addAttachment(mailbox, draft.id, file);
  await graph(`/users/${mailbox}/messages/${draft.id}/send`, { method: "POST" });
  return { messageId: draft.id, conversationId: draft.conversationId };
}

export interface InboxMessage {
  id: string;
  subject: string;
  fromEmail: string;
  receivedAt: string;
  conversationId: string;
  // Just the new part of a reply (Graph's uniqueBody), falling back to the
  // full body when Outlook can't separate it.
  text: string;
  // The whole message, including anything quoted below a forward.
  fullText: string;
  hasAttachments: boolean;
  // A picture embedded in the body of the email (what a phone photo pasted into a reply becomes). Microsoft's
  // hasAttachments leaves these out, so a reply whose only file is one reads as having no attachments.
  hasInlineImages: boolean;
  // Sent by a mail system rather than a person (an out-of-office is one) - from the Auto-Submitted header.
  autoReplied: boolean;
}

// The HOP@ inbox by default; pass another mailbox the app is allowed to read (the Sales mailbox, for out-of-office replies).
export async function listInboxSince(sinceISO: string, limit: number, mailboxAddress?: string): Promise<InboxMessage[]> {
  const mailbox = encodeURIComponent(mailboxAddress ?? agentMailbox());
  const params = new URLSearchParams({
    $filter: `receivedDateTime ge ${sinceISO}`,
    $orderby: "receivedDateTime asc",
    $top: String(limit),
    $select: "id,subject,from,receivedDateTime,conversationId,uniqueBody,body,hasAttachments,internetMessageHeaders",
  });
  const res = await graph(`/users/${mailbox}/mailFolders/inbox/messages?${params}`);
  const json = (await res.json()) as {
    value: {
      id: string;
      subject: string | null;
      from?: { emailAddress?: { address?: string } };
      receivedDateTime: string;
      conversationId: string;
      uniqueBody?: { content?: string };
      body?: { content?: string };
      hasAttachments?: boolean;
      internetMessageHeaders?: { name: string; value: string }[];
    }[];
  };
  return json.value.map((m) => ({
    id: m.id,
    subject: m.subject ?? "",
    fromEmail: (m.from?.emailAddress?.address ?? "").toLowerCase(),
    receivedAt: m.receivedDateTime,
    conversationId: m.conversationId,
    text: (m.uniqueBody?.content || m.body?.content || "").trim(),
    fullText: (m.body?.content || m.uniqueBody?.content || "").trim(),
    hasAttachments: m.hasAttachments === true,
    hasInlineImages: /<img\b[^>]*\bsrc\s*=\s*["']cid:|\[cid:[^\]\s]+\]/i.test(m.body?.content ?? m.uniqueBody?.content ?? ""),
    autoReplied: (m.internetMessageHeaders ?? []).some((h) => /^auto-submitted$/i.test(h.name) && !/^no$/i.test(h.value.trim())),
  }));
}

export interface MailAttachment {
  fileName: string;
  contentType: string;
  data: Buffer;
}

// Files only (no forwarded emails or links). Capped - a signed POD is a
// scan or a photo, and anything bigger than this isn't one. Photos pasted
// into the body of an email (phones do this) arrive as "inline" attachments,
// so those are kept too - but only when big enough to be a photo, not a
// signature logo.
// Scanned invoices with their PODs behind them run past 15 MB (Ro-Ca's invoice 1509 is 33 pages).
const MAX_ATTACHMENT_BYTES = 30 * 1024 * 1024;
const MAX_ATTACHMENTS = 5;
const MIN_INLINE_BYTES = 40_000;

export async function listAttachments(messageId: string): Promise<MailAttachment[]> {
  const mailbox = encodeURIComponent(agentMailbox());
  const res = await graph(
    `/users/${mailbox}/messages/${messageId}/attachments?$select=id,name,contentType,size,isInline`,
  );
  const json = (await res.json()) as {
    value: { "@odata.type"?: string; id: string; name?: string; contentType?: string; size?: number; isInline?: boolean }[];
  };

  const out: MailAttachment[] = [];
  for (const a of json.value) {
    if (out.length >= MAX_ATTACHMENTS) break;
    if (a["@odata.type"] !== "#microsoft.graph.fileAttachment") continue;
    if ((a.size ?? 0) > MAX_ATTACHMENT_BYTES || (a.size ?? 0) < (a.isInline ? MIN_INLINE_BYTES : 2_000)) continue;
    const contentType = a.contentType ?? "application/octet-stream";
    if (!/^(application\/pdf|image\/(jpeg|png|webp|gif))$/i.test(contentType)) continue;

    // $value streams the raw file, so large attachments don't have to fit in
    // a base64 JSON field.
    const fileRes = await graph(`/users/${mailbox}/messages/${messageId}/attachments/${a.id}/$value`, {
      headers: { "Content-Type": "application/octet-stream" },
    });
    out.push({
      fileName: a.name ?? "attachment",
      contentType: contentType.toLowerCase(),
      data: Buffer.from(await fileRes.arrayBuffer()),
    });
  }
  return out;
}

// Excel (.xlsx) files attached to a message, e.g. the cold storage Inventory Report. With
// onlyNamed, only files whose name matches are downloaded.
export async function listXlsxAttachments(messageId: string, onlyNamed?: RegExp): Promise<{ fileName: string; data: Buffer }[]> {
  const mailbox = encodeURIComponent(agentMailbox());
  const res = await graph(`/users/${mailbox}/messages/${messageId}/attachments?$select=id,name,contentType,size,isInline`);
  const json = (await res.json()) as {
    value: { "@odata.type"?: string; id: string; name?: string; size?: number; isInline?: boolean }[];
  };

  const out: { fileName: string; data: Buffer }[] = [];
  for (const a of json.value) {
    if (out.length >= 3) break;
    const name = a.name ?? "";
    if (a["@odata.type"] !== "#microsoft.graph.fileAttachment" || a.isInline) continue;
    if (!/\.xlsx$/i.test(name) || (a.size ?? 0) > MAX_ATTACHMENT_BYTES) continue;
    if (onlyNamed && !onlyNamed.test(name)) continue;
    const fileRes = await graph(`/users/${mailbox}/messages/${messageId}/attachments/${a.id}/$value`, {
      headers: { "Content-Type": "application/octet-stream" },
    });
    out.push({ fileName: name, data: Buffer.from(await fileRes.arrayBuffer()) });
  }
  return out;
}

export async function markRead(messageId: string): Promise<void> {
  const mailbox = encodeURIComponent(agentMailbox());
  await graph(`/users/${mailbox}/messages/${messageId}`, {
    method: "PATCH",
    body: JSON.stringify({ isRead: true }),
  });
}

// Statement files a person emails to the HOP@ mailbox: PDF, Excel or CSV (inline logos and pictures are skipped).
// Old .xls files are listed too, so the agent can say it can't read them instead of silently ignoring them.
export async function listStatementAttachments(messageId: string): Promise<MailAttachment[]> {
  const mailbox = encodeURIComponent(agentMailbox());
  const res = await graph(`/users/${mailbox}/messages/${messageId}/attachments?$select=id,name,contentType,size,isInline`);
  const json = (await res.json()) as {
    value: { "@odata.type"?: string; id: string; name?: string; contentType?: string; size?: number; isInline?: boolean }[];
  };

  const out: MailAttachment[] = [];
  for (const a of json.value) {
    // A carrier often sends each invoice with its own scanned POD (10 files for 5 invoices, interleaved): the PODs are
    // never read, so they are skipped here and don't use up the limit.
    if (out.length >= 15) break;
    const name = a.name ?? "";
    if (a["@odata.type"] !== "#microsoft.graph.fileAttachment" || a.isInline) continue;
    if (/(^|[^a-z])pod([^a-z]|$)|camscanner/i.test(name)) continue;
    if ((a.size ?? 0) > MAX_ATTACHMENT_BYTES || (a.size ?? 0) < 200) continue;
    if (!/\.(pdf|xlsx|xls|csv|txt)$/i.test(name) && !/pdf/i.test(a.contentType ?? "")) continue;
    const fileRes = await graph(`/users/${mailbox}/messages/${messageId}/attachments/${a.id}/$value`, {
      headers: { "Content-Type": "application/octet-stream" },
    });
    out.push({ fileName: name || "attachment", contentType: (a.contentType ?? "application/octet-stream").toLowerCase(), data: Buffer.from(await fileRes.arrayBuffer()) });
  }
  return out;
}

// Pictures pasted into a repack request (a screenshot of the iSolve "To Repack" screen). Signature logos and the
// mail add-in's banner images are skipped - only real screenshots / photos, a few at most.
export async function listRepackImages(messageId: string): Promise<MailAttachment[]> {
  const mailbox = encodeURIComponent(agentMailbox());
  const res = await graph(`/users/${mailbox}/messages/${messageId}/attachments?$select=id,name,contentType,size,isInline`);
  const json = (await res.json()) as {
    value: { "@odata.type"?: string; id: string; name?: string; contentType?: string; size?: number }[];
  };
  const out: MailAttachment[] = [];
  for (const a of json.value) {
    if (out.length >= 3) break;
    const name = a.name ?? "";
    const contentType = (a.contentType ?? "").toLowerCase();
    if (a["@odata.type"] !== "#microsoft.graph.fileAttachment") continue;
    if (!/^image\/(png|jpeg|webp|gif)$/.test(contentType)) continue;
    if (/^lsi-attach|logo|signature|outlook-/i.test(name)) continue;
    if ((a.size ?? 0) < 15_000 || (a.size ?? 0) > MAX_ATTACHMENT_BYTES) continue;
    const fileRes = await graph(`/users/${mailbox}/messages/${messageId}/attachments/${a.id}/$value`, {
      headers: { "Content-Type": "application/octet-stream" },
    });
    out.push({ fileName: name || "image", contentType, data: Buffer.from(await fileRes.arrayBuffer()) });
  }
  return out;
}

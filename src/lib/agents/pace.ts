// Keeps HOPS from sending email in bursts - Microsoft blocks a mailbox from sending outside the company when it looks like
// spam. Two limits:
//   - every email waits until GAP_MS after the one before it;
//   - one background pass sends at most PER_PASS automatic batch emails (reminders, ETA requests...). The rest are still
//     due, so the next pass (5 minutes later) picks them up.
const GAP_MS = 1500;
export const PER_PASS = 8;

let queue: Promise<void> = Promise.resolve();
let lastSend = 0;

export function paceSend(): Promise<void> {
  queue = queue.then(async () => {
    const wait = lastSend + GAP_MS - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    lastSend = Date.now();
  });
  return queue;
}

// null = not inside a background pass (someone pressing a button): no cap.
let left: number | null = null;

export function startBatchPass(): void {
  left = PER_PASS;
}

export function endBatchPass(): void {
  left = null;
}

// Call before each automatic batch email. False = this pass is full, leave the rest for the next one.
export function takeBatchSlot(): boolean {
  if (left === null) return true;
  if (left <= 0) return false;
  left--;
  return true;
}

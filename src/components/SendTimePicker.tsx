"use client";

import { useState } from "react";
import { utcToLocalInput } from "@/lib/scheduleTime";

// "Send now" or "Send later" for any email button. value is "" for now, otherwise "YYYY-MM-DDTHH:mm" in company (Central) time.
// The email goes out within 15 minutes of the time chosen (the mail clock ticks every 15 minutes).
export default function SendTimePicker({ value, onChange, disabled, dark }: { value: string; onChange: (v: string) => void; disabled?: boolean; dark?: boolean }) {
  const [later, setLater] = useState(value !== "");
  const muted = dark ? "text-white/60" : "text-black/60";
  const chip = dark ? "border-white/20 hover:bg-white/10" : "border-black/20 hover:bg-black/5";

  // Presets are worked out in company time, whatever time zone this computer is in.
  const preset = (hourOffset: number | "tomorrow", hour?: number) => {
    const base = Date.now();
    if (hourOffset === "tomorrow") {
      const day = utcToLocalInput(base + 24 * 3_600_000).slice(0, 10);
      return `${day}T${String(hour).padStart(2, "0")}:00`;
    }
    const t = utcToLocalInput(base + hourOffset * 3_600_000);
    return `${t.slice(0, 14)}${t.slice(14, 16) < "30" ? "00" : "30"}`;
  };

  return (
    <div className="space-y-1.5 text-xs">
      <div className="flex items-center gap-1">
        <span className={`font-medium ${muted}`}>When:</span>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setLater(false);
            onChange("");
          }}
          className={`rounded-md border px-2 py-1 font-medium ${!later ? "border-green-600 bg-green-600 text-white" : chip}`}
        >
          Send now
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => {
            setLater(true);
            if (!value) onChange(preset("tomorrow", 7));
          }}
          className={`rounded-md border px-2 py-1 font-medium ${later ? "border-green-600 bg-green-600 text-white" : chip}`}
        >
          Send later
        </button>
      </div>
      {later && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="datetime-local"
            step={900}
            value={value}
            min={utcToLocalInput(Date.now())}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            className="rounded-md border border-gray-300 bg-white px-2 py-1 text-black"
          />
          <span className={muted}>Central time</span>
          <button type="button" disabled={disabled} onClick={() => onChange(preset(1))} className={`rounded-md border px-1.5 py-0.5 ${chip}`}>
            In 1 hour
          </button>
          <button type="button" disabled={disabled} onClick={() => onChange(preset("tomorrow", 6))} className={`rounded-md border px-1.5 py-0.5 ${chip}`}>
            Tomorrow 6 AM
          </button>
          <button type="button" disabled={disabled} onClick={() => onChange(preset("tomorrow", 8))} className={`rounded-md border px-1.5 py-0.5 ${chip}`}>
            Tomorrow 8 AM
          </button>
          <span className={`w-full ${muted}`}>It goes out within 15 minutes of that time. Cancel it any time before then on SubManagement &gt; Scheduled Emails.</span>
        </div>
      )}
    </div>
  );
}

"use client";

import { useEffect, useId, useRef, useState } from "react";

const lc = (v: string) => v.trim().toLowerCase();

// A drop-down you can type in to narrow the list. Only a value from the list can be chosen.
export default function SearchSelect({
  value,
  options,
  onChange,
  placeholder = "Select",
  emptyText = "Nothing matches",
  className = "",
  ariaLabel,
}: {
  value: string;
  options: string[];
  onChange: (v: string) => void;
  placeholder?: string;
  emptyText?: string;
  className?: string;
  ariaLabel?: string;
}) {
  const listId = useId();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState<string | null>(null); // null = not typing, show the chosen value
  const [active, setActive] = useState(0);
  // Fixed to the screen, so a scrolling table around the box can't cut the list off.
  const [place, setPlace] = useState<{ left: number; top?: number; bottom?: number; width: number }>({ left: 0, top: 0, width: 0 });

  const shown = query ? options.filter((o) => lc(o).includes(lc(query))) : options;

  function show() {
    const box = input.current!.getBoundingClientRect();
    const width = Math.max(box.width, 180);
    const left = Math.min(box.left, window.innerWidth - width - 8);
    setPlace(window.innerHeight - box.bottom < 260 && box.top > window.innerHeight - box.bottom ? { left, bottom: window.innerHeight - box.top + 4, width } : { left, top: box.bottom + 4, width });
    setActive(Math.max(0, options.findIndex((o) => lc(o) === lc(value))));
    setOpen(true);
  }

  function close() {
    setOpen(false);
    setQuery(null);
  }

  function choose(v: string) {
    onChange(v);
    close();
  }

  // What was typed counts only if it is exactly one of the options; emptying the box clears the value.
  function leave() {
    if (query !== null) {
      const hit = options.find((o) => lc(o) === lc(query));
      if (hit) onChange(hit);
      else if (query.trim() === "") onChange("");
    }
    close();
  }

  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => {
      if (e.target !== list.current) setOpen(false);
    };
    window.addEventListener("scroll", away, true);
    window.addEventListener("resize", away);
    return () => {
      window.removeEventListener("scroll", away, true);
      window.removeEventListener("resize", away);
    };
  }, [open]);

  useEffect(() => {
    if (open) list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [open, active]);

  return (
    <span className="relative block">
      <input
        ref={input}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-label={ariaLabel}
        autoComplete="off"
        value={query ?? value}
        placeholder={placeholder}
        onFocus={(e) => {
          e.target.select();
          show();
        }}
        onClick={() => !open && show()}
        onBlur={leave}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
          if (!open) show();
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) return show();
            setActive((a) => Math.min(Math.max(a + (e.key === "ArrowDown" ? 1 : -1), 0), Math.max(shown.length - 1, 0)));
          } else if (e.key === "Enter" && open) {
            e.preventDefault();
            if (shown[active]) choose(shown[active]);
          } else if (e.key === "Escape") close();
        }}
        className={`${className} !pr-6`}
      />
      <svg viewBox="0 0 24 24" className="pointer-events-none absolute right-1.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 opacity-60" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
        <path d="M6 9l6 6 6-6" />
      </svg>
      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          // Keeps the box focused while the list is clicked or scrolled.
          onMouseDown={(e) => e.preventDefault()}
          style={{ position: "fixed", ...place }}
          className="z-[80] max-h-60 overflow-y-auto rounded-md border border-black/20 bg-white py-1 text-left text-sm font-normal text-black shadow-xl dark:border-white/25"
        >
          {shown.map((o, i) => (
            <li
              key={o}
              role="option"
              aria-selected={lc(o) === lc(value)}
              onMouseEnter={() => setActive(i)}
              onClick={() => choose(o)}
              className={`cursor-pointer px-2.5 py-1.5 ${i === active ? "bg-green-600 text-white" : ""} ${lc(o) === lc(value) ? "font-semibold" : ""}`}
            >
              {o}
            </li>
          ))}
          {shown.length === 0 && <li className="px-2.5 py-1.5 opacity-60">{emptyText}</li>}
        </ul>
      )}
    </span>
  );
}

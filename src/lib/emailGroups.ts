export interface EmailGroup {
  id: string;
  name: string;
  emails: string[];
}

// "a@x.com, b@y.com; c@z.com" (commas, semicolons, spaces or new lines) -> a clean list without repeats.
export function parseEmails(text: string): { emails: string[]; bad: string[] } {
  const parts = text
    .split(/[\s,;<>]+/)
    .map((p) => p.trim().toLowerCase())
    .filter(Boolean);
  const good = (p: string) => /^[^@]+@[^@]+\.[^@]+$/.test(p);
  return { emails: [...new Set(parts.filter(good))], bad: parts.filter((p) => !good(p)) };
}

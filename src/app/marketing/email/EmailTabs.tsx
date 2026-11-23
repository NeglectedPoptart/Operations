import Link from "next/link";

// Campaigns | Audience switcher shown at the top of both Email pages.
export default function EmailTabs({ active }: { active: "campaigns" | "audience" }) {
  const tab = (on: boolean) => `rounded-t px-4 py-2 text-sm font-semibold ${on ? "border-b-2 border-green-700 text-green-800 dark:text-green-400" : "text-black/60 hover:text-black dark:text-white/60 dark:hover:text-white"}`;
  return (
    <div className="mb-4 flex gap-1 border-b border-black/10 dark:border-white/10">
      <Link href="/marketing/email" className={tab(active === "campaigns")}>
        Campaigns
      </Link>
      <Link href="/marketing/email/audience" className={tab(active === "audience")}>
        Audience
      </Link>
    </div>
  );
}

import { createClient } from "@/lib/supabase/server";
import WorkbookClient from "./WorkbookClient";

export const metadata = { title: "Workbook" };

// A blank spreadsheet. The draft stays in this browser; saved workbooks live in the database and can be shared.
export default async function WorkbookPage() {
  const supabase = await createClient();
  const { data: { user } } = await supabase.auth.getUser();
  return <WorkbookClient userId={user?.id ?? ""} userEmail={user?.email ?? ""} />;
}

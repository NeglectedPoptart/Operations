import WorkbookClient from "./WorkbookClient";

export const metadata = { title: "Workbook" };

// A blank scratch spreadsheet. Nothing goes to the database; it is kept in this browser.
export default function WorkbookPage() {
  return <WorkbookClient />;
}

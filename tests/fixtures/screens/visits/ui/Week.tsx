import { format, useList, WhenLoaded } from "@inferdopt/ui";

export default function Week() {
  const visits = useList("visit", { sort: "subject" });
  return (
    <WhenLoaded state={visits}>
      {(page) => <p className="px-6 text-ink">{page.items.map((visit) => `${visit._title} ${format.number(visit.hours as string)}`).join(", ")}</p>}
    </WhenLoaded>
  );
}

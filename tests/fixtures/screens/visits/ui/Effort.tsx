import { useRecord, useRecordId } from "@inferdopt/ui";

export default function Effort() {
  const visit = useRecord("visit", useRecordId());
  return <p>{visit.data ? `${visit.data.hours} Stunden` : ""}</p>;
}

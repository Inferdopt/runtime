import { renderScreen, screen } from "@inferdopt/ui/testing";
import { expect, it } from "vitest";
import Effort from "./Effort";

it("shows the hours of its record", async () => {
  renderScreen(<Effort />, { records: { visit: [{ id: "v1", subject: "Abnahme", hours: "3" }] }, recordId: "v1" });
  expect(await screen.findByText("3 Stunden")).toBeTruthy();
});

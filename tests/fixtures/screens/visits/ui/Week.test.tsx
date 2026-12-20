import { renderScreen, screen } from "@inferdopt/ui/testing";
import { expect, it } from "vitest";
import Week from "./Week";

it("lists the visits with their hours", async () => {
  renderScreen(<Week />, { records: { visit: [{ subject: "Abnahme", hours: "2.5" }, { subject: "Aufmaß", hours: "1" }] } });
  expect(await screen.findByText("Abnahme 2,5, Aufmaß 1")).toBeTruthy();
});

// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { printPdf } from "./print";
import { Viewer } from "./Viewer";

vi.mock("./print", () => ({ printPdf: vi.fn().mockResolvedValue(undefined) }));
vi.mock("./PdfPages", () => ({ PdfPages: () => null }));

const api = { link: vi.fn().mockResolvedValue({ url: "https://files.example/f1", until: Date.now() + 600_000 }) };
afterEach(cleanup);

// The invoices of a month as one PDF: printed with one click, without opening it elsewhere first.
it("prints a PDF it shows, and offers no printing for a photo", async () => {
  const shown = render(<Viewer api={api} files={[{ id: "f1", name: "Monatsrechnungen Januar 2027.pdf", mime: "application/pdf", size: 1 }]} onClose={() => {}} />);
  (await screen.findByRole("button", { name: "Drucken" })).click();
  expect(printPdf).toHaveBeenCalledWith("https://files.example/f1");
  shown.unmount();
  render(<Viewer api={api} files={[{ id: "f2", name: "Stand.jpg", mime: "image/jpeg", size: 1 }]} onClose={() => {}} />);
  await screen.findByRole("link", { name: "In neuem Tab öffnen" });
  expect(screen.queryByRole("button", { name: "Drucken" })).toBeNull();
});

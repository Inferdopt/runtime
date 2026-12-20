// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { Setting } from "../api";
import { OrgContext } from "../org";
import { SettingFile } from "./SettingsScreen";

afterEach(() => vi.restoreAllMocks());

const TEMPLATE: Setting = { key: "template", type: "file", label: "Vorlage Rechnung (Word)", default: "templates/rechnung.docx", value: null };

function shown(setting: Setting, api: Record<string, unknown> = {}) {
  const onSaved = vi.fn();
  render(
    <OrgContext.Provider value={{ root: "/app", api: api as never, meta: {} as never, report: () => {} }}>
      <SettingFile module="invoices" setting={setting} onSaved={onSaved} />
    </OrgContext.Provider>,
  );
  return onSaved;
}

const buttons = () => screen.getAllByRole("button").map((button) => button.textContent);

it.each([
  ["the module's template", TEMPLATE, "Ihr nutzt die mitgelieferte Vorlage.", ["Vorlage herunterladen", "Datei hochladen"]],
  ["their own template", { ...TEMPLATE, value: "f1", file_name: "Unsere Rechnung.docx" }, "Ihr nutzt eure eigene Vorlage „Unsere Rechnung.docx“.", ["Vorlage herunterladen", "Andere Datei hochladen", "Mitgelieferte Vorlage nehmen"]],
  ["no file at all", { ...TEMPLATE, default: null }, "Noch keine Datei.", ["Datei hochladen"]],
])("says which file is in use with %s and offers what fits", (_, setting, state, offered) => {
  shown(setting);
  expect(screen.getByText(state)).toBeTruthy();
  expect(buttons()).toEqual(offered);
});

it("downloads what is in use through a link", async () => {
  const link = vi.fn().mockResolvedValue({ url: "/o/acme/api/admin/settings/invoices/template/file?link=t", until: 0 });
  const click = vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {});
  shown(TEMPLATE, { link });
  fireEvent.click(screen.getByRole("button", { name: "Vorlage herunterladen" }));
  await waitFor(() => expect(click).toHaveBeenCalled());
  expect(link).toHaveBeenCalledWith("/api/admin/settings/invoices/template/file");
});

it("saves an upload at once and takes the module's template back by emptying the setting", async () => {
  const saved = { module: "invoices", title: "Rechnungen", settings: [] };
  const api = { upload: vi.fn().mockResolvedValue({ id: "f2", name: "Neu.docx" }), saveSettings: vi.fn().mockResolvedValue(saved) };
  const onSaved = shown({ ...TEMPLATE, value: "f1", file_name: "Alt.docx" }, api);
  fireEvent.change(screen.getByLabelText("Vorlage Rechnung (Word)", { selector: "input" }), { target: { files: [new File(["x"], "Neu.docx")] } });
  await waitFor(() => expect(api.saveSettings).toHaveBeenCalledWith("invoices", { template: "f2" }));
  fireEvent.click(screen.getByRole("button", { name: "Mitgelieferte Vorlage nehmen" }));
  await waitFor(() => expect(api.saveSettings).toHaveBeenLastCalledWith("invoices", { template: null }));
  expect(onSaved).toHaveBeenCalledTimes(2);
});

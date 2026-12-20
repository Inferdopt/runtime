// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Picker, type PickOption } from "./Picker";

afterEach(cleanup);
Element.prototype.scrollIntoView = () => undefined;

const BEFORE: PickOption[] = [{ value: "a1", label: "Verlängerung des Mietzeitraums" }];
const FOUND: PickOption[] = [{ value: "k1", label: "Kentia Palme, 300 cm" }];

function Searching({ options, searched, loading, onPick }: { options: PickOption[]; searched: string; loading: boolean; onPick: (option: PickOption) => void }) {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} type="button">Artikel</button>
      <Picker anchor={anchor} label="Artikel" options={options} searched={searched} loading={loading} onSearch={() => {}} onPick={onPick} onClose={() => {}} />
    </>
  );
}

// Enter right after typing waits for what the typed text finds instead of taking a row found for the text before.
it("picks the first option found for what was typed, also when Enter comes before them", () => {
  const onPick = vi.fn();
  const { rerender } = render(<Searching options={BEFORE} searched="" loading={false} onPick={onPick} />);
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "Kentia" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(onPick).not.toHaveBeenCalled();

  rerender(<Searching options={BEFORE} searched="Kentia" loading onPick={onPick} />);
  expect(onPick).not.toHaveBeenCalled();
  rerender(<Searching options={FOUND} searched="Kentia" loading={false} onPick={onPick} />);
  expect(onPick).toHaveBeenCalledExactlyOnceWith(FOUND[0]);
});

it("keeps the value picked before when what was typed finds nothing", () => {
  const onPick = vi.fn();
  const onClear = vi.fn();
  function Picked({ options, searched }: { options: PickOption[]; searched: string }) {
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button ref={anchor} type="button">Artikel</button>
        <Picker anchor={anchor} label="Artikel" options={options} selected="a1" searched={searched} onSearch={() => {}} onPick={onPick} onClear={onClear} onClose={() => {}} />
      </>
    );
  }
  const { rerender } = render(<Picked options={BEFORE} searched="" />);
  const field = screen.getByRole("combobox");
  fireEvent.change(field, { target: { value: "Xylophon" } });
  fireEvent.keyDown(field, { key: "Enter" });
  rerender(<Picked options={[]} searched="Xylophon" />);
  expect(onClear).not.toHaveBeenCalled();
  expect(onPick).not.toHaveBeenCalled();
});

// A list that goes on beyond what is loaded asks for more past its last option instead of starting over.
it("asks for more when the arrow keys go past the last option there is", () => {
  const onMore = vi.fn();
  function Longer() {
    const anchor = useRef<HTMLButtonElement>(null);
    return (
      <>
        <button ref={anchor} type="button">Artikel</button>
        <Picker anchor={anchor} label="Artikel" options={[...BEFORE, ...FOUND]} onSearch={() => {}} onMore={onMore} onPick={() => {}} onClose={() => {}} />
      </>
    );
  }
  vi.stubGlobal("IntersectionObserver", class { observe(): void {} disconnect(): void {} });
  render(<Longer />);
  const field = screen.getByRole("combobox");
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(onMore).not.toHaveBeenCalled();
  fireEvent.keyDown(field, { key: "ArrowDown" });
  expect(onMore).toHaveBeenCalledOnce();
  expect(screen.getAllByRole("option")[1]?.className).toContain("bg-surface-sunken");
  vi.unstubAllGlobals();
});

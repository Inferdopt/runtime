import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { compile, optimize } from "@tailwindcss/node";
import { Scanner } from "@tailwindcss/oxide";
import { build } from "esbuild";
import ts from "typescript";
import { appNotes, pageNotes } from "./page-notes.mjs";
import { pageReads } from "./page-reads.mjs";

// A module's own screens (docs/SCREENS.md), checked and built: the rules (imports only from the allow-list, no reach
// past the SDK), the typecheck against the SDK, one ES module of the named components whose imports of react and
// @inferdopt/ui are the shell's own copies, and the Tailwind classes the screens use with the shell's tokens as its
// `styles`. module-ui.mjs runs it once (the gate, the package set); screens-worker.mjs keeps one checker for the
// workshop's pages, which reuses the parsed SDK, libraries and types between checks.
//
// Input: {folder, components: [name], packages: [name], typecheck, out?, maxBytes, workshop?, emit?}. `workshop`: the
// pages a workshop writes, with its rules on parts and the page grid, sentences naming the file alone. Answer:
// {problems: [sentence], notes: [sentence], bytes, code (the bundle, null when problems), parts: {<component>: [{id,
// label, code}]}, reads: {<component>: what it reads and draws (page-reads.mjs)}}.

const SHELL = path.resolve(import.meta.dirname, "..");
const SDK = "@inferdopt/ui";
const TESTING = ["@inferdopt/ui/testing", "vitest"];
// imports that are the shell's own copies at run time, also when a package of the allow-list imports them
const SHARED = /^(react|react-dom|react\/jsx-runtime|@inferdopt\/ui)$/;
// what a screen may not reach: the page's globals past the SDK (the session, the network, other windows) and the
// machine's in tests; resolved by the type checker, so a variable of the screen's own with such a name is fine
const FORBIDDEN_GLOBALS = new Set([
  "window", "self", "globalThis", "global", "document", "parent", "top", "frames", "opener", "location", "history",
  "navigator", "localStorage", "sessionStorage", "indexedDB", "caches", "cookieStore", "fetch", "XMLHttpRequest",
  "WebSocket", "WebSocketStream", "EventSource", "BroadcastChannel", "Worker", "SharedWorker", "importScripts",
  "postMessage", "open", "close", "alert", "confirm", "prompt", "Image", "Audio", "eval", "Function", "require",
  "process", "module", "exports", "Buffer", "__dirname", "__filename",
]);
// members of the page's own objects that lead past the SDK (an element's window, a cookie, raw HTML)
const FORBIDDEN_MEMBERS = new Set([
  "view", "ownerDocument", "defaultView", "contentWindow", "contentDocument", "cookie", "innerHTML", "outerHTML",
  "insertAdjacentHTML", "sendBeacon",
]);
// reached on any value, they lead to the language's insides
const FORBIDDEN_ANYWHERE = new Set(["constructor", "__proto__", "prototype"]);
const RULE = `Daten und alles andere kommen in eigenen Ansichten nur über ${SDK} (useList, useRecord, useAggregate, useRoute, useWrite, useNavigate).`;

// The workshop's look (src/sdk/ui/DESIGN.md) is a default: colours, type, emoji and corners of its own pass. Only a
// `<style>` of its own is refused, as it would reach past the page into the whole platform.
const OWN_STYLE = "Ein eigenes `<style>` wirkt auf die ganze Plattform. Schreib Farbe und Schrift an das Element: Klassen (auch `bg-[#7c3aed]`, `font-serif`) oder `style={{ … }}`.";
const PART_ID = /^[a-z0-9_-]+$/;
// the page's own frame: `PageGrid` with its `PagePart`s (src/sdk/PageGrid.tsx)
const GRID = "PageGrid";
const PART = "PagePart";
// what draws a frame and a title of its own (catalog.json `card`, and the parts that stand without a card around
// them): never inside a `Card` or one another
const CATALOG = JSON.parse(readFileSync(path.join(SHELL, "src", "sdk", "ui", "catalog.json"), "utf8"));
const FRAMED = new Set([...CATALOG.filter((entry) => entry.card && entry.name !== "Card").map((entry) => entry.name), "BigNumber", "DataTable", "Place"]);
// what a part takes, said where a workshop's page gives it a prop it does not have (the page's author knows the parts
// from the design's examples, not their every prop)
const TAKES = new Map(CATALOG.map((entry) => [entry.name, entry.props.filter((prop) => prop.name !== "ghost").map((prop) => `${prop.name}${prop.required ? "" : "?"}${prop.values ? `: ${prop.values.map((value) => JSON.stringify(value)).join(" | ")}` : ""}`).join(", ")]));
const takes = (said) => {
  const part = /does not exist on type 'IntrinsicAttributes & (\w+)Props/.exec(said)?.[1];
  return TAKES.has(part) ? `\`${part}\` nimmt: ${TAKES.get(part)}.` : undefined;
};
// a title stands on one line (designlinie 3): what a figure's card and a chart's card hold of it where the page is narrow
const TITLE_FIGURE = 24;
const TITLE_MOST = 36;
const HINTS = [
  [/Property '\w+' does not exist on type '\{ id: string; name: string; admin/, "`usePerson()` gibt die Person selbst: `const person = usePerson()` mit `id`, `name`, `admin`, `positions`."],
  [/Property 'isLoading'/, "`useList` gibt `{ data, loading, error }`."],
  // Gemini took `useList(…)` for its rows in both runs of 15 December
  [/Property '\w+' does not exist on type 'Loaded</, "`useList` und `useAggregate` geben `{ data, loading, error }`: die Zeilen sind `useList(…).data?.items ?? []` und `useAggregate(…).data ?? []`, alle gezählt `useList(…).data?.total`."],
  [/'className' does not exist on type 'IntrinsicAttributes & CardProps'|'title' is missing in type .* 'CardProps'/, "`Card` braucht `title` und nimmt kein `className`."],
  [/Index signature for type 'string' is missing/, "Zeilen für Diagramme und Tabellen als `type Zeile = { … }` schreiben, nicht als `interface`."],
  [/undefined\)\[\]' is not assignable/, "Nimm `Object.values(gruppen)` statt `Object.keys(gruppen).map((key) => gruppen[key])`."],
  [/Type 'unknown' is not assignable to type 'ReactNode'/, "Ein Wert ohne Typ vor `&&` ergibt keinen Inhalt: `{row.feld ? <span>…</span> : null}` statt `{row.feld && …}`, einen Wert selbst als `{String(row.feld ?? \"\")}`."],
  [/'unknown'|type '\{\}'/, "Werte einer Zeile haben keinen Typ: `String(row.name ?? \"\")`, `Number(row.betrag ?? 0)`."],
  [/'string \| undefined'|possibly 'undefined'|'\w+ \| undefined' is not assignable/, "Ein Zugriff über einen Index oder Namen kann leer sein: `?? \"\"` dahinter, oder vorher prüfen."],
  [/'null' is not assignable to type 'SetStateAction<string>'/, "Ein Eingabefeld gibt auch `null`: `onChange={(value) => setX(value ?? \"\")}`."],
  [/'\w+' does not exist in type 'TableColumn'/, "Eine Spalte zeichnet ihre Zellen selbst. Farbe nach der Zeile: `tone={(row, key) => (key === \"faellig\" && … ? \"red\" : undefined)}` an der Tabelle (`Place` oder `DataTable`)."],
  [/'on(?!Open)\w+' does not exist on type 'IntrinsicAttributes & (?:Place|DataTable)Props'/, "Ein Klick auf den Namen einer Zeile: `onOpen={(id) => …}` an der Tabelle (`Place` oder `DataTable`)."],
];
const UNFRAMED = "zeichnet seinen eigenen Rahmen mit Titel: setz es direkt in den Block und gib ihm den Titel als `title`.";
const ROWS = "Die Blöcke einer Reihe ergeben zusammen 12 Spalten (`span` 3, 4, 6, 8, 9 oder 12).";
const LISTS = new Set(["List", "Place", "DataTable", "WorkList", "Board"]);
const BANNER = "Besser steht der CreateBanner in einem eigenen Block (`span={12}`) über der Liste; die Liste füllt dann ihren Block.";
const PARTS = "Jeder Block der Seite (Kennzahl, Diagramm, Tabelle, Formular) steht in `<PagePart id=\"<kennung>\" label=\"<Name für die Person>\" span={…}>` (Kennung aus Kleinbuchstaben, Ziffern, - und _), beides als feste Texte.";

const OPTIONS = {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  jsx: ts.JsxEmit.ReactJSX,
  lib: ["lib.es2023.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  types: [],
  strict: true,
  noEmit: true,
  skipLibCheck: true,
  isolatedModules: true,
  allowImportingTsExtensions: true,
  noUncheckedIndexedAccess: true,
  baseUrl: SHELL,
  paths: { [SDK]: ["src/sdk/index.ts"], [TESTING[0]]: ["src/sdk/testing.tsx"] },
};

const isTest = (file) => /\.test\.tsx?$/.test(file);

function filesOf(directory) {
  return readdirSync(directory).flatMap((name) => {
    const file = path.join(directory, name);
    if (statSync(file).isDirectory()) return filesOf(file);
    return /\.tsx?$/.test(name) ? [file] : [];
  });
}

// One checker: the parsed files outside the checked folder (the SDK, the libraries, the packages' types) are kept and
// the program before is handed on, so a check after the first parses only the screens' own files.
export function createChecker() {
  const host = ts.createCompilerHost(OPTIONS);
  const parsed = new Map();
  const read = host.getSourceFile.bind(host);
  let folder = "";
  let before;
  host.getSourceFile = (fileName, language, onError, fresh) => {
    if (fileName.startsWith(folder + path.sep)) return read(fileName, language, onError, fresh);
    const key = `${fileName}\0${typeof language === "object" ? language.languageVersion : language}`;
    if (!parsed.has(key)) parsed.set(key, read(fileName, language, onError, fresh));
    return parsed.get(key);
  };
  return (input) => {
    folder = input.folder;
    const program = ts.createProgram({ rootNames: filesOf(input.folder), options: OPTIONS, host, oldProgram: before });
    before = program;
    return checkWith(program, input);
  };
}

async function checkWith(program, input) {
  const { folder, components, packages, maxBytes, workshop = false } = input;
  const IMPORTS = `Eigene Ansichten binden nur ${SDK}, eigene Dateien (./…) und diese Pakete ein: ${packages.join(", ")}; Tests dazu ${TESTING.join(" und ")}.`;
  const files = program.getRootFileNames();
  const checker = program.getTypeChecker();
  const problems = [];
  // what a workshop's page may keep but reads better otherwise: said to the agent beside the preview, no refusal
  const notes = [];
  const parts = {};
  const reads = {};
  // a workshop's page is named by its file alone, a module's screen as ui/<file>
  const base = workshop ? folder : path.dirname(folder);
  const relative = (file) => path.relative(base, file).split(path.sep).join("/");
  const at = (file, node) => `${relative(file)}, Zeile ${node.getSourceFile().getLineAndCharacterOfPosition(node.getStart()).line + 1}`;
  const fromLibrary = (symbol) =>
    (symbol?.declarations ?? []).some((declaration) => {
      const source = declaration.getSourceFile();
      return program.isSourceFileDefaultLibrary(source) || source.fileName.includes("/node_modules/@types/node/");
    });
  const unresolvedOrLibrary = (symbol) => !symbol || fromLibrary(symbol);
  const isName = (node) => {
    const parent = node.parent;
    return (
      (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
      ((ts.isPropertyAssignment(parent) || ts.isPropertySignature(parent) || ts.isPropertyDeclaration(parent) || ts.isMethodDeclaration(parent) || ts.isMethodSignature(parent) || ts.isEnumMember(parent)) && parent.name === node) ||
      (ts.isBindingElement(parent) && parent.propertyName === node) ||
      (ts.isImportSpecifier(parent) && parent.propertyName === node) ||
      ts.isJsxAttribute(parent) ||
      ts.isQualifiedName(parent)
    );
  };
  const allowedImport = (file, specifier) => {
    if (specifier.startsWith(".")) {
      const target = path.resolve(path.dirname(file), specifier);
      return target === folder || target.startsWith(folder + path.sep);
    }
    if (specifier === SDK || (isTest(file) && TESTING.includes(specifier))) return true;
    return packages.some((name) => specifier === name || specifier.startsWith(`${name}/`));
  };

  const rules = (file, source) => {
    const visit = (node) => {
      const specifier =
        (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)
          ? node.moduleSpecifier.text
          : null;
      if (specifier !== null && !allowedImport(file, specifier)) problems.push(`${at(file, node)}: \`${specifier}\` darf nicht eingebunden werden. ${IMPORTS}`);
      if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword) problems.push(`${at(file, node)}: \`import()\` ist nicht erlaubt; binde oben fest ein. ${IMPORTS}`);
      if (ts.isIdentifier(node) && FORBIDDEN_ANYWHERE.has(node.text)) problems.push(`${at(file, node)}: \`${node.text}\` ist in eigenen Ansichten nicht erlaubt.`);
      else if (ts.isIdentifier(node) && FORBIDDEN_GLOBALS.has(node.text) && !isName(node) && unresolvedOrLibrary(checker.getSymbolAtLocation(node))) problems.push(`${at(file, node)}: \`${node.text}\` ist in eigenen Ansichten nicht erlaubt. ${RULE}`);
      if (ts.isPropertyAccessExpression(node) && FORBIDDEN_MEMBERS.has(node.name.text) && fromLibrary(checker.getSymbolAtLocation(node.name))) problems.push(`${at(file, node)}: \`.${node.name.text}\` ist in eigenen Ansichten nicht erlaubt. ${RULE}`);
      if (ts.isElementAccessExpression(node) && ts.isStringLiteral(node.argumentExpression) && FORBIDDEN_ANYWHERE.has(node.argumentExpression.text)) problems.push(`${at(file, node)}: \`${node.argumentExpression.text}\` ist in eigenen Ansichten nicht erlaubt.`);
      if (ts.isJsxAttribute(node) && node.name.getText() === "dangerouslySetInnerHTML") problems.push(`${at(file, node)}: \`dangerouslySetInnerHTML\` ist nicht erlaubt; schreib Text und Elemente in JSX.`);
      if (workshop && (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null)?.tagName.getText() === "style") problems.push(`${at(file, node)}: ${OWN_STYLE}`);
      ts.forEachChild(node, visit);
    };
    visit(source);
  };

  // the parts of a workshop's page: each block a `PagePart` with fixed `id` and `label`; null when another element
  // carries `data-part`
  const partsIn = (file, source) => {
    const found = [];
    let raw = null;
    const attribute = (opening, name) => opening.attributes.properties.find((one) => ts.isJsxAttribute(one) && one.name.getText() === name);
    const visit = (node) => {
      const opening = ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null;
      const tag = opening?.tagName.getText();
      const named = opening && attribute(opening, tag === PART ? "id" : "data-part");
      if (named) {
        const id = literal(named);
        const label = literal(attribute(opening, "label"));
        if (tag !== PART) raw ??= named;
        else if (id === null || !PART_ID.test(id)) problems.push(`${at(file, named)}: Der Block braucht eine feste Kennung. ${PARTS}`);
        else if (!label?.trim()) problems.push(`${at(file, named)}: Dem Block \`${id}\` fehlt ein fester Name. ${PARTS}`);
        else if (found.some((part) => part.id === id)) problems.push(`${at(file, named)}: Der Block \`${id}\` steht zweimal auf der Seite; jede Kennung nur einmal.`);
        else found.push({ id, label: label.trim(), code: node.getText() });
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    if (raw) problems.push(`${at(file, raw)}: \`data-part\` steht an einem eigenen Element; ein Block ist ein \`<${PART}>\` im \`<${GRID}>\`. ${PARTS}`);
    return raw ? null : found;
  };

  // a workshop's page keeps the frame: nothing that draws its own frame stands in another one, and the blocks written
  // straight into a `PageGrid` fill its rows of twelve columns
  const frame = (file, source) => {
    const tagOf = (node) => (ts.isJsxElement(node) ? node.openingElement : ts.isJsxSelfClosingElement(node) ? node : null)?.tagName.getText();
    let grids = 0;
    // the element a part or the frame stands in: fragments, conditions and loops between them do not count
    const elementAround = (node) => {
      for (let at = node.parent; at && !ts.isSourceFile(at); at = at.parent) if (tagOf(at)) return tagOf(at);
      return null;
    };
    const visit = (node, around) => {
      const tag = tagOf(node);
      if (tag === GRID) grids += 1;
      // a part a component of the page's own returns has no element around it here
      if (tag === PART && elementAround(node) && elementAround(node) !== GRID) problems.push(`${at(file, node)}: \`<${PART}>\` steht direkt im \`<${GRID}>\`, nicht in \`<${elementAround(node)}>\`. ${ROWS}`);
      if (tag === GRID && elementAround(node)) problems.push(`${at(file, node)}: \`<${GRID}>\` ist das äußerste Element der Seite; um es steht nichts (hier \`<${elementAround(node)}>\`).`);
      if (tag && FRAMED.has(tag) && around) problems.push(`${at(file, node)}: \`<${tag}>\` steht in \`<${around}>\`, ${UNFRAMED}`);
      const title = tag && (FRAMED.has(tag) || tag === "Card") ? literal((ts.isJsxElement(node) ? node.openingElement : node).attributes.properties.find((one) => ts.isJsxAttribute(one) && one.name.getText() === "title")) : null;
      const most = tag === "BigNumber" ? TITLE_FIGURE : TITLE_MOST;
      if (title && title.length > most) notes.push(`${at(file, node)}: Der Titel „${title}“ ist lang (${title.length} Zeichen, höchstens ${most}): er steht gekürzt da, der ganze Text hinter dem (i). Ein bis drei Wörter, der Rest in \`info\`.`);
      if (tag === GRID && ts.isJsxElement(node)) rows(file, node);
      if (tag === PART) bannerBeside(file, node, tagOf);
      const inside = tag === "Card" || FRAMED.has(tag) ? tag : around;
      ts.forEachChild(node, (child) => visit(child, inside));
    };
    visit(source, null);
    if (grids !== 1) problems.push(`${relative(file)}: Die Seite gibt genau ein \`<${GRID}>\` zurück, darin ihre Blöcke als \`<${PART}>\`. ${ROWS}`);
  };
  const rows = (file, grid) => {
    const blocks = grid.children.filter((child) => ts.isJsxElement(child) || ts.isJsxSelfClosingElement(child) || ts.isJsxExpression(child));
    const spans = blocks.map((block) => {
      const opening = ts.isJsxElement(block) ? block.openingElement : ts.isJsxSelfClosingElement(block) ? block : null;
      if (opening?.tagName.getText() !== PART) return null;
      const span = opening.attributes.properties.find((one) => ts.isJsxAttribute(one) && one.name.getText() === "span")?.initializer;
      if (!span) return { id: literal(opening.attributes.properties.find((one) => ts.isJsxAttribute(one) && one.name.getText() === "id")), span: 12 };
      const number = ts.isJsxExpression(span) && span.expression && ts.isNumericLiteral(span.expression) ? Number(span.expression.text) : null;
      return number === null ? null : { id: literal(opening.attributes.properties.find((one) => ts.isJsxAttribute(one) && one.name.getText() === "id")), span: number };
    });
    // a block that is worked out (a condition, a component of the page's own) leaves its row open to the eye
    if (!spans.length || spans.includes(null)) return;
    let row = [];
    const closed = [];
    for (const one of spans) {
      if (row.reduce((sum, part) => sum + part.span, 0) + one.span > 12) [row] = [[], closed.push(row)];
      row.push(one);
    }
    closed.push(row);
    closed.forEach((parts, index) => {
      const sum = parts.reduce((total, part) => total + part.span, 0);
      if (sum !== 12) problems.push(`${at(file, grid)}: Reihe ${index + 1} der Seite hat ${sum} von 12 Spalten (${parts.map((part) => `${part.id} ${part.span}`).join(", ")}). ${ROWS}`);
    });
  };

  // a banner that makes records shares no block with their list: the list then takes the block's height under it
  const bannerBeside = (file, part, tagOf) => {
    const inside = [];
    const visit = (node) => {
      if (tagOf(node)) inside.push(tagOf(node));
      ts.forEachChild(node, visit);
    };
    ts.forEachChild(part, visit);
    const listed = inside.find((tag) => LISTS.has(tag));
    if (inside.includes("CreateBanner") && listed) notes.push(`${at(file, part)}: \`<CreateBanner>\` steht mit \`<${listed}>\` in einem Block. ${BANNER}`);
  };

  for (const file of files) rules(file, program.getSourceFile(file));
  if (workshop) {
    for (const name of components) {
      const file = path.join(folder, `${name}.tsx`);
      const source = program.getSourceFile(file);
      if (!source) continue;
      const found = partsIn(file, source);
      parts[name] = found ?? [];
      reads[name] = pageReads(ts, checker, source, (node) => at(file, node));
      if (found && !found.length) problems.push(`${relative(file)}: Die Seite hat keinen Block. ${PARTS}`);
      if (found?.length) frame(file, source);
      if (found?.length) notes.push(...pageNotes(source, (node) => at(file, node)));
    }
    notes.push(...appNotes(components));
  }

  // a type error as a writer fixes it: the head of its chain, its types cut, and the deepest reason, where the chain
  // says what is wrong (`'onRowClick' does not exist in type …`) after a whole object type
  const HEAD = 160;
  const typeError = (message) => {
    if (typeof message === "string") return message;
    let deepest = message;
    while (deepest.next?.length) deepest = deepest.next[deepest.next.length - 1];
    const head = message.messageText.length > HEAD ? `${message.messageText.slice(0, HEAD - 1)}…` : message.messageText;
    return deepest === message ? head : `${head} – ${deepest.messageText}`;
  };

  // the words a workshop page's error is about (`parts[1]`): the agent changes those, not a line it guesses
  const WORDS = 60;
  const about = (diagnostic) => {
    const words = diagnostic.file.text.slice(diagnostic.start ?? 0, (diagnostic.start ?? 0) + (diagnostic.length ?? 0)).trim();
    return workshop && words && words.length <= WORDS && !words.includes("\n") ? ` bei \`${words}\`` : "";
  };

  if (input.typecheck && !problems.length) {
    const own = files.map((file) => program.getSourceFile(file)).filter(Boolean);
    const found = [...program.getOptionsDiagnostics(), ...program.getGlobalDiagnostics(), ...own.flatMap((source) => [...program.getSyntacticDiagnostics(source), ...program.getSemanticDiagnostics(source)])];
    const hinted = new Set();
    for (const diagnostic of found.filter((one) => one.file).slice(0, 12)) {
      const { line } = diagnostic.file.getLineAndCharacterOfPosition(diagnostic.start ?? 0);
      const said = typeError(diagnostic.messageText);
      // what the error most often means in a workshop's page, said once with the first of its kind
      const hint = workshop ? [...HINTS.filter(([pattern]) => pattern.test(said)).map(([, text]) => text), takes(said)].find((text) => text && !hinted.has(text)) : undefined;
      if (hint) hinted.add(hint);
      problems.push(`${relative(diagnostic.file.fileName)}, Zeile ${line + 1}: Typfehler${about(diagnostic)}: ${said}${hint ? ` → ${hint}` : ""}`);
    }
  }

  let bytes = 0;
  let code = null;
  if (!problems.length) {
    const missing = components.filter((name) => !existsSync(path.join(folder, `${name}.tsx`)));
    for (const name of missing) problems.push(`${relative(path.join(folder, `${name}.tsx`))} fehlt; das Manifest nennt die Ansicht \`${name}\`.`);
    if (!missing.length) {
      try {
        const entry = `${components.map((name) => `export { default as ${name} } from "./${name}.tsx";`).join("\n")}\nexport const styles = ${JSON.stringify(await styles(folder))};\n`;
        const built = await build({
          stdin: { contents: entry, resolveDir: folder, loader: "ts", sourcefile: "ui/index.ts" },
          absWorkingDir: path.dirname(folder),
          bundle: true,
          write: false,
          format: "esm",
          platform: "browser",
          target: "es2022",
          jsx: "automatic",
          minify: true,
          legalComments: "none",
          logLevel: "silent",
          define: { "process.env.NODE_ENV": '"production"' },
          plugins: [shared],
        });
        bytes = built.outputFiles[0].contents.byteLength;
        if (bytes > maxBytes) problems.push(`Die eigenen Ansichten sind zusammen ${Math.ceil(bytes / 1024)} KB groß; erlaubt sind ${Math.floor(maxBytes / 1024)} KB. Nimm weniger aus den Paketen (einzelne Funktionen statt ganzer Pakete).`);
        else code = built.outputFiles[0].text;
      } catch (error) {
        for (const found of error.errors ?? [{ text: String(error) }]) {
          const where = found.location ? `${relative(path.resolve(folder, "..", found.location.file))}, Zeile ${found.location.line}: ` : "";
          problems.push(`${where}${found.text}`);
        }
      }
    }
  }

  // the copy's place on this machine means nothing to whoever reads the sentence
  const place = `${base}/`;
  return { problems: problems.map((problem) => problem.replaceAll(place, "")), notes: notes.map((note) => note.replaceAll(place, "")), bytes, code, parts, reads };
}

// a JSX attribute's fixed text (`"x"` or `{"x"}`); null when it is worked out
function literal(attribute) {
  const value = attribute?.initializer;
  if (!value) return null;
  if (ts.isStringLiteral(value)) return value.text;
  const inner = ts.isJsxExpression(value) ? value.expression : null;
  return inner && (ts.isStringLiteral(inner) || ts.isNoSubstitutionTemplateLiteral(inner)) ? inner.text : null;
}

// The Tailwind classes the screens use, as the shell defines them: its theme block, the utilities that are used.
async function styles(folder) {
  const shell = readFileSync(path.join(SHELL, "src", "index.css"), "utf8");
  const theme = /@theme\s*\{([^}]*)\}/.exec(shell)?.[1] ?? "";
  // the shell's own variants (`narrow:`, `touch:`), so a screen lays out for a phone as the standard screens do
  const variants = shell.match(/^@custom-variant [^;]+;$/gm) ?? [];
  const css = `@layer theme, base, components, utilities;\n@import "tailwindcss/theme.css" layer(theme);\n@import "tailwindcss/utilities.css" layer(utilities);\n@theme {${theme}}\n${variants.join("\n")}\n`;
  // a fresh compiler each time: one keeps every class it ever built (a few ms to make)
  const compiler = await compile(css, { base: SHELL, onDependency: () => {} });
  const scanner = new Scanner({ sources: [{ base: folder, pattern: "**/*.tsx", negated: false }, { base: folder, pattern: "**/*.test.tsx", negated: true }] });
  return optimize(compiler.build(scanner.scan()), { minify: true }).code;
}

const shared = {
  name: "shell",
  setup(builder) {
    builder.onResolve({ filter: SHARED }, (asked) => ({ path: asked.path, namespace: "shell" }));
    builder.onLoad({ filter: /.*/, namespace: "shell" }, (asked) => ({ contents: `module.exports = globalThis.inferdoptShell[${JSON.stringify(asked.path)}];`, loader: "js" }));
  },
};

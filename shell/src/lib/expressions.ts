// The manifests' expression language (`when`, `locked_when`, `formula`) as the mock needs it, and the shell to offer
// a related record only while its `when` holds. The real one is module_platform/manifest/expressions.py; this follows its rules: numbers are numbers, a missing value
// equals only `null`, ordering against it is false, dividing by zero gives no value.

type Node =
  | { kind: "value"; value: unknown }
  | { kind: "name"; name: string }
  | { kind: "list"; items: Node[] }
  | { kind: "call"; name: string; args: Node[] }
  | { kind: "unary"; op: string; operand: Node }
  | { kind: "binary"; op: string; left: Node; right: Node };

type Scope = { record: Record<string, unknown>; me: string | null; now: Date };

const TOKEN = /\s*(?:(\d+(?:\.\d+)?)|'([^']*)'|"([^"]*)"|(==|!=|<=|>=|[-+*/<>()[\],])|([A-Za-z_][A-Za-z0-9_]*))/y;
const WORDS: Record<string, unknown> = { true: true, false: false, null: null };
const COMPARISONS = new Set(["==", "!=", "<", "<=", ">", ">=", "in", "not in"]);

type Token = { kind: "value"; value: unknown } | { kind: "op" | "name"; text: string };

function tokens(text: string): Token[] {
  const found: Token[] = [];
  TOKEN.lastIndex = 0;
  while (TOKEN.lastIndex < text.trimEnd().length) {
    const at = TOKEN.lastIndex;
    const match = TOKEN.exec(text);
    if (!match) throw new Error(`cannot read "${text}" at ${at}`);
    const [, number, single, double, op, name] = match;
    if (number !== undefined) found.push({ kind: "value", value: Number(number) });
    else if (single !== undefined || double !== undefined) found.push({ kind: "value", value: single ?? double });
    else if (op !== undefined) found.push({ kind: "op", text: op });
    else if (name !== undefined && name in WORDS) found.push({ kind: "value", value: WORDS[name] });
    else found.push({ kind: "name", text: name ?? "" });
  }
  return found;
}

function parse(text: string): Node {
  const all = tokens(text);
  let at = 0;
  const peek = () => all[at];
  const word = (text: string) => {
    const token = peek();
    return token !== undefined && token.kind !== "value" && token.text === text;
  };
  const take = (text: string) => (word(text) ? (at++, true) : false);
  const expect = (text: string) => {
    if (!take(text)) throw new Error(`"${text}" expected`);
  };
  const list = (close: string): Node[] => {
    const items: Node[] = [];
    while (!take(close)) {
      items.push(or());
      if (!word(close)) expect(",");
    }
    return items;
  };

  function primary(): Node {
    const token = all[at++];
    if (!token) throw new Error("the expression ends too early");
    if (token.kind === "value") return token;
    if (token.text === "(") {
      const inner = or();
      expect(")");
      return inner;
    }
    if (token.text === "[") return { kind: "list", items: list("]") };
    if (token.text === "-") return { kind: "unary", op: "-", operand: primary() };
    if (token.kind === "name") return take("(") ? { kind: "call", name: token.text, args: list(")") } : { kind: "name", name: token.text };
    throw new Error(`"${token.text}" does not belong here`);
  }
  const chain = (next: () => Node, ops: string[]) => (): Node => {
    let left = next();
    for (let op = ops.find(take); op; op = ops.find(take)) left = { kind: "binary", op, left, right: next() };
    return left;
  };
  const product = chain(primary, ["*", "/"]);
  const sum = chain(product, ["+", "-"]);
  function comparison(): Node {
    const left = sum();
    const negated = word("not") && all[at + 1]?.kind === "name" && (all[at + 1] as { text: string }).text === "in";
    if (negated) at++;
    const token = peek();
    const op = token && token.kind !== "value" && COMPARISONS.has(negated ? "not in" : token.text) ? (negated ? "not in" : token.text) : null;
    if (!op) return left;
    at++;
    return { kind: "binary", op, left, right: sum() };
  }
  const not = (): Node => (take("not") ? { kind: "unary", op: "not", operand: not() } : comparison());
  const and = chain(not, ["and"]);
  const or = chain(and, ["or"]);

  const tree = or();
  if (at < all.length) throw new Error(`"${text}" goes on after its end`);
  return tree;
}

const parsed = new Map<string, Node>();
const missing = (value: unknown) => value === null || value === undefined || value === "";
const number = (value: unknown) => (missing(value) || Number.isNaN(Number(value)) ? null : Number(value));
const same = (left: unknown, right: unknown) => (missing(left) || missing(right) ? missing(left) && missing(right) : typeof left === "number" || typeof right === "number" ? Number(left) === Number(right) : left === right);

function order(left: unknown, right: unknown): number | null {
  if (missing(left) || missing(right)) return null;
  if (typeof left === "number" || typeof right === "number") return Number(left) - Number(right);
  return String(left) < String(right) ? -1 : String(left) > String(right) ? 1 : 0;
}

const ORDERED: Record<string, (difference: number) => boolean> = { "<": (d) => d < 0, "<=": (d) => d <= 0, ">": (d) => d > 0, ">=": (d) => d >= 0 };
const ARITHMETIC: Record<string, (left: number, right: number) => number | null> = { "+": (a, b) => a + b, "-": (a, b) => a - b, "*": (a, b) => a * b, "/": (a, b) => (b === 0 ? null : a / b) };

function run(node: Node, scope: Scope): unknown {
  if (node.kind === "value") return node.value;
  if (node.kind === "list") return node.items.map((item) => run(item, scope));
  if (node.kind === "name") {
    if (node.name === "today") return localDay(scope.now);
    if (node.name === "now") return scope.now.toISOString();
    if (node.name === "me") return scope.me;
    return scope.record[node.name] ?? null;
  }
  if (node.kind === "call") {
    const args = node.args.map((arg) => run(arg, scope));
    if (node.name === "coalesce") return args.find((arg) => !missing(arg)) ?? null;
    if (node.name === "round") {
      const [value, digits] = [number(args[0]), number(args[1]) ?? 0];
      return value === null ? null : Math.round(value * 10 ** digits + Number.EPSILON) / 10 ** digits;
    }
    throw new Error(`unknown function ${node.name}`);
  }
  if (node.kind === "unary") {
    const value = run(node.operand, scope);
    return node.op === "not" ? !value : number(value) === null ? null : -Number(value);
  }
  if (node.op === "and") return Boolean(run(node.left, scope)) && Boolean(run(node.right, scope));
  if (node.op === "or") return Boolean(run(node.left, scope)) || Boolean(run(node.right, scope));
  const [left, right] = [run(node.left, scope), run(node.right, scope)];
  if (node.op === "==") return same(left, right);
  if (node.op === "!=") return !same(left, right);
  if (node.op === "in" || node.op === "not in") return (Array.isArray(right) && right.some((item) => same(left, item))) === (node.op === "in");
  const compare = ORDERED[node.op];
  if (compare) {
    const difference = order(left, right);
    return difference !== null && compare(difference);
  }
  const [a, b] = [number(left), number(right)];
  return a === null || b === null ? null : (ARITHMETIC[node.op]?.(a, b) ?? null);
}

export function localDay(time: Date): string {
  return `${time.getFullYear()}-${String(time.getMonth() + 1).padStart(2, "0")}-${String(time.getDate()).padStart(2, "0")}`;
}

export function evaluate(text: string, scope: Scope): unknown {
  let tree = parsed.get(text);
  if (!tree) parsed.set(text, (tree = parse(text)));
  return run(tree, scope);
}

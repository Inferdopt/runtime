// a field one types into: its keys, the space and Ctrl+Z too, are the person's text
const TYPED = new Set(["text", "search", "email", "tel", "url", "number", "password"]);

export const takesText = (target: Element) => target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement && TYPED.has(target.type)) || (target instanceof HTMLElement && target.isContentEditable);

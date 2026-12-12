// Small helpers for building screens.

type Props<K extends keyof HTMLElementTagNameMap> = Partial<HTMLElementTagNameMap[K]>;

/** Make an element: el("a", { className: "btn", href: "#/host" }, "Host a game"). Strings become text, never HTML. */
export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Props<K> = {},
  ...children: (Node | string)[]
): HTMLElementTagNameMap[K] {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

/** What the router shows. */
export interface Screen {
  element: HTMLElement;
  /** Called when the page moves on to another screen: close connections and stop timers here. */
  dispose?(): void;
}

/** The outer element of a screen. `name` picks its CSS class and is how tests find it. */
export function section(name: string, ...children: (Node | string)[]): HTMLElement {
  const node = el("section", { className: `screen screen-${name}` }, ...children);
  node.dataset.screen = name;
  return node;
}

export const heading = (text: string): HTMLElement => el("h1", { className: "brand" }, text);

/** Something that went wrong, read out by screen readers when it appears. */
export const errorLine = (text: string): HTMLElement => el("p", { className: "error", role: "alert" }, text);

/**
 * Stop a text box taking more than `max` characters, spaces around them aside.
 * maxlength would cut a pasted " ABCD" short, and counts an emoji as two.
 */
export function limitLength(input: HTMLInputElement, max: number): void {
  input.addEventListener("input", (event) => {
    // Not while a keyboard is still composing a character: changing the text would break it.
    if ((event as InputEvent).isComposing) return;
    const characters = [...input.value.trim()];
    if (characters.length > max) input.value = characters.slice(0, max).join("");
  });
}

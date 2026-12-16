type Child = Node | string;
type Attrs = Record<string, string>;

export const el = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attrs: Attrs = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag);
  for (const [name, value] of Object.entries(attrs)) node.setAttribute(name, value);
  node.append(...children);
  return node;
};

export const mount = (root: HTMLElement, ...children: Child[]): void => {
  root.replaceChildren(...children);
};

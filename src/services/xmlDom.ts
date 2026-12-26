export function inXmlNamespace(parent: Element, element: Element): boolean {
  return element.namespaceURI === null || element.namespaceURI === parent.namespaceURI;
}

function isProjectDescendant(parent: Element, element: Element): boolean {
  for (let node: Element | null = element; node && node !== parent; node = node.parentElement) {
    if (!inXmlNamespace(parent, node)) return false;
  }
  return true;
}

export function descendantElements(parent: Element, localName: string): Element[] {
  return Array.from(parent.getElementsByTagNameNS('*', localName)).filter(el => isProjectDescendant(parent, el));
}

export function descendantText(parent: Element, localName: string): string {
  for (const el of parent.getElementsByTagNameNS('*', localName)) {
    if (isProjectDescendant(parent, el)) return el.textContent?.trim() || '';
  }
  return '';
}

export function directChildText(parent: Element, tagName: string): string {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === tagName && inXmlNamespace(parent, child)) {
      return child.textContent?.trim() || '';
    }
  }
  return '';
}

export function childElementNames(parent: Element): string[] {
  const names: string[] = [];
  for (const child of parent.children) {
    if (inXmlNamespace(parent, child)) names.push(child.localName);
  }
  return names;
}

export function childElements(parent: Element, localName: string): Element[] {
  const found: Element[] = [];
  for (const child of parent.children) {
    if (child.localName === localName && inXmlNamespace(parent, child)) found.push(child);
  }
  return found;
}

export function startsWithNames(names: readonly string[], prefix: readonly string[]): boolean {
  return prefix.every((name, i) => names[i] === name);
}

export function toInt(text: string, fallback = 0): number {
  const n = parseInt(text);
  return isNaN(n) ? fallback : n;
}

export function toFloat(text: string, fallback = 0): number {
  const n = parseFloat(text);
  return isNaN(n) ? fallback : n;
}

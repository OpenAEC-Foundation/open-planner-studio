export function descendantElements(parent: Element, localName: string): HTMLCollectionOf<Element> {
  return parent.getElementsByTagNameNS(parent.namespaceURI, localName);
}

export function descendantText(parent: Element, tagName: string): string {
  const el = descendantElements(parent, tagName)[0];
  return el?.textContent?.trim() || '';
}

export function directChildText(parent: Element, tagName: string): string {
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === tagName && child.namespaceURI === parent.namespaceURI) {
      return child.textContent?.trim() || '';
    }
  }
  return '';
}

export function childElementNames(parent: Element): string[] {
  const names: string[] = [];
  for (const child of parent.children) {
    if (child.namespaceURI === parent.namespaceURI) names.push(child.localName);
  }
  return names;
}

export function childElements(parent: Element, localName: string): Element[] {
  const found: Element[] = [];
  for (const child of parent.children) {
    if (child.localName === localName && child.namespaceURI === parent.namespaceURI) found.push(child);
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

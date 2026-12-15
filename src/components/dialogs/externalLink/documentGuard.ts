/** Een open dialoog mag nooit naar een ander document schrijven, ook niet als beide documenten
 * toevallig dezelfde taak-id bevatten. */
export function externalLinkDialogDocumentIsCurrent(
  openedDocumentId: string,
  currentDocumentId: string,
): boolean {
  return openedDocumentId === currentDocumentId;
}

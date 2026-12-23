import { sanitizeHTMLForEditor } from "../util/convertHTML";

/** A signature that the user wrote as HTML source. It is a normal signature string,
 * wrapped in this `<div>`, so that it is stored and synced like any other signature.
 * The editor shows it as one block, and keeps its `style` attributes. */
export const kCustomHTMLSignatureSelector = "div[data-html-signature]";

/** @returns the `<div>` of the signature, or null, if the user didn't write it as HTML */
function customHTMLElement(signatureHTML: string | null): Element | null {
  let body = new DOMParser().parseFromString(signatureHTML ?? "", "text/html").body;
  let only = body.childElementCount == 1 ? body.firstElementChild : null;
  return only?.matches(kCustomHTMLSignatureSelector) ? only : null;
}

export function isCustomHTMLSignature(signatureHTML: string | null): boolean {
  return !!customHTMLElement(signatureHTML);
}

/** The HTML that the user wrote */
export function customHTMLSource(signatureHTML: string | null): string {
  return customHTMLElement(signatureHTML)?.innerHTML ?? signatureHTML ?? "";
}

/** Removes scripts, `<style>` and unsafe URLs, and wraps it as custom HTML signature */
export function toCustomHTMLSignature(source: string): string {
  // Parse on its own first, so that e.g. a stray `</div>` can't break out of the wrapper.
  // `DOMParser` runs and loads nothing.
  let body = new DOMParser().parseFromString(source ?? "", "text/html").body;
  let div = body.ownerDocument.createElement("div");
  div.setAttribute("data-html-signature", "");
  div.innerHTML = body.innerHTML;
  return sanitizeHTMLForEditor(div.outerHTML);
}

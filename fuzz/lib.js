import { template as html } from "../lib/html.js";
import { isDiagnostic, template as root, text } from "../lib/index.js";
import { template as plain } from "../lib/text.js";

// Malformed templates and bad expressions surface as SyntaxError at compile
// time; block nesting and expression depth are both capped, so a stack
// overflow is a real finding like anything else. An error sjabloon did not
// produce is a finding too, whatever its class.
export const isCompileErr = (e) => e instanceof SyntaxError && isDiagnostic(e);

// shortcut: `display()` lets `String()` throw on a value with no primitive
// form (a null-prototype hash literal) as V8's native, unlocated TypeError;
// match it by message until sjabloon reports it as a diagnostic.
const unprintable = (e) =>
  e instanceof TypeError && e.message === "Cannot convert object to primitive value";

// Rendering adds xprsn's runtime guard (TypeError).
export const isRenderErr = (e) =>
  ((e instanceof SyntaxError || e instanceof TypeError) && isDiagnostic(e)) || unprintable(e);

export function compileOnly(src) {
  let raw = false;
  try {
    root(src);
  } catch (e) {
    if (!isCompileErr(e)) throw e;
    raw = e.code === "SJABLOON_RAW_TAG";
  }
  try {
    html(src);
  } catch (e) {
    if (!isCompileErr(e)) throw e;
    // Only the raw-less editions reject {{{ }}}; html owns that form.
    if (raw && e.code === "SJABLOON_RAW_TAG") throw new Error("html rejected its own raw tag");
  }
}

export function renderSafe(src, values, funcs) {
  let a, b;
  try {
    a = root(src, funcs);
    b = plain(src, funcs);
  } catch (e) {
    if (!isCompileErr(e)) throw e;
    return;
  }
  // The token edition defers stringification, so it renders values the string
  // edition cannot convert to a primitive — the failure resurfaces at the
  // join instead. The invariant is therefore about text(tokens), not the raw
  // render: it must fail exactly when the string edition fails.
  let tokens, joined, str, tokenErr, strErr;
  try {
    tokens = a(values);
  } catch (e) {
    if (!isRenderErr(e)) throw e;
    tokenErr = e;
  }
  if (!tokenErr) {
    try {
      joined = text(tokens);
    } catch (e) {
      if (!isRenderErr(e)) throw e;
      tokenErr = e;
    }
  }
  try {
    str = b(values);
  } catch (e) {
    if (!isRenderErr(e)) throw e;
    strErr = e;
  }

  if ((tokenErr === undefined) !== (strErr === undefined))
    throw new Error("text(tokens) and the string render disagree on failure");
  if (tokenErr) return;
  // Concatenation order IS token order, so this pins ordering completely;
  // all that is left for the loop below is the shape discriminant.
  if (joined !== str) throw new Error("text(tokens) diverged from the plain render");
  for (const t of tokens) {
    const lit = Object.hasOwn(t, "literal");
    if (lit === Object.hasOwn(t, "value")) throw new Error("token is neither or both forms");
    if (!lit) continue;
    if (typeof t.literal !== "string" || !t.literal)
      throw new Error("empty or non-string literal token");
    if (!src.includes(t.literal)) throw new Error("literal token text is not in the template");
  }
}

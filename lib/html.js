/**
 * The HTML edition: `{{ }}` HTML-escapes, `{{{ }}}` interpolates raw.
 * Everything else in sjabloon is output-neutral; escaping lives here and
 * nowhere else.
 */
import { display, make } from "./core.js";

/** @type {Record<string, string>} */
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const RE = /[&<>"']/g;

/**
 * HTML-escape one display string. Slicing around `exec` matches beats a
 * `replace` callback (a call per match) and a `charCodeAt` walk (a step per
 * character).
 *
 * @param {string} s One value's display text.
 * @returns {string} The same text with `& < > " '` replaced by entities.
 */
const esc = (s) => {
  // A throw part way through would leave the shared regex primed for the next value.
  RE.lastIndex = 0;
  let m,
    out = "",
    last = 0;
  while ((m = RE.exec(s))) {
    out += s.slice(last, m.index) + ESC[m[0]];
    last = m.index + 1;
  }
  return last ? out + s.slice(last) : s;
};

export { isDiagnostic, relocate } from "./core.js";

export const { template, render } = make([
  (text) => (scope, acc) => (acc.text += text),
  (expr) => (scope, acc) => (acc.text += esc(display(expr(scope)))),
  (expr) => (scope, acc) => (acc.text += display(expr(scope))),
  () => ({ text: "" }),
  (acc) => acc.text,
]);

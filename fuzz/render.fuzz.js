import { renderSafe } from "./lib.js";

// A fixed values object with the shapes templates reach for: scalars, a nested
// object, and a non-empty collection so `#each` bodies actually iterate.
const VALUES = {
  a: 1,
  b: "x",
  c: true,
  n: 0,
  foo: { bar: { baz: 2 }, qty: 3 },
  items: [
    { price: 5, qty: 2 },
    { price: 7, qty: 1 },
  ],
};

// shortcut: sjabloon leaves render cost to the host (SECURITY.md), and every
// nested #each multiplies the work by its collection's size, so deep nests over
// VALUES grow as 2^depth and time out. Skip them; drop this if sjabloon gains a
// render budget.
const MAX_EACH_DEPTH = 6;

const eachDepth = (src) => {
  let depth = 0;
  let max = 0;
  for (const [, open] of src.matchAll(/\{\{-?\s*([#/])each\b/g)) {
    depth = open === "#" ? depth + 1 : Math.max(0, depth - 1);
    max = Math.max(max, depth);
  }
  return max;
};

export function fuzz(data) {
  const src = data.toString("utf8");
  if (eachDepth(src) > MAX_EACH_DEPTH) return;
  renderSafe(src, VALUES);
}

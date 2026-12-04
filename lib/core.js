/**
 * Tiny, CSP-safe template engine powered by xprsn expressions.
 * Templates compile to a composition of closures; template text is never
 * turned into JavaScript, so strict CSP is satisfied.
 *
 * The shared core: lexer, parser and diagnostics, with output left to the
 * profile each entry passes to `make()`.
 */
import { adopt, mint, relocate as relocateFault, store } from "waarmerk";
import { compile, isDiagnostic as isXprsnDiagnostic, relocate as relocateXprsn } from "xprsn";

/**
 * @import { SjabloonDiagnostic, SjabloonErrorCode, SjabloonFunctions, SjabloonRead, SjabloonRenderer, SjabloonValues } from './types.js'
 * @import { Relocation, Store } from 'waarmerk'
 * @import { XprsnErrorCode } from 'xprsn'
 * @template A
 * @typedef {(scope: any, acc: A) => void} Node One compiled node: appends into
 *   `acc` and returns nothing.
 */

/**
 * One lexer token: `[0, text]` for a static run, or
 * `[1|2, body, start, end, bodyStart]` for a raw or normal tag. Deliberately
 * loose: the two kinds differ in arity and the parser indexes positionally.
 *
 * @internal
 * @typedef {any[]} Tok
 */

/**
 * The stored value is the owning compile's `names`, which that renderer's
 * `isDiagnostic` compares against.
 *
 * @type {Store<SjabloonErrorCode | XprsnErrorCode>}
 */
const diags = store("sjabloon");

/** Check whether an error was produced or translated by sjabloon. */
export const isDiagnostic = diags.isDiagnostic;

/**
 * Copy a diagnostic into an embedder's coordinates. xprsn makes its half of
 * the copy, so a translated diagnostic stays registered in both stores.
 * `adopt` takes no fields: the descriptors already carried `blocks` across,
 * and defining it again would redefine a non-configurable property.
 *
 * @param {any} diag A diagnostic produced or translated by sjabloon.
 * @param {Relocation} [opts]
 * @returns {SjabloonDiagnostic} The relocated copy.
 * @throws {TypeError} When `diag` is not a sjabloon diagnostic.
 */
export const relocate = (diag, opts) =>
  /** @type {any} */ (
    isDiagnostic(diag) && isXprsnDiagnostic(diag)
      ? adopt(diags, relocateXprsn(diag, opts), undefined, diags.origin(diag))
      : relocateFault(diags, diag, opts)
  );

// One shared prototype for renders that omit `values`. A fresh `{}` would give
// each wrapper its own hidden class, so lookups go megamorphic and such a
// render costs ~12x one that passes values. Frozen: it is shared.
const EMPTY = Object.freeze({});

const NO_TAG = () => undefined;

/**
 * Rethrow an xprsn diagnostic that `guard` accepts in this template's
 * coordinates, as ours; rethrow anything else untouched. Always throws.
 *
 * `guard` is a plain predicate, not a type guard: `e` is retyped, not
 * narrowed. The explicit `never` is what makes a catch block terminal.
 *
 * @type {(e: any, start: number, context: any, own: any,
 *   guard?: (e: unknown) => boolean) => never}
 */
const translated = (e, start, context, own, guard = isXprsnDiagnostic) => {
  if (!guard(e)) throw e;
  throw adopt(diags, relocateXprsn(e, { offset: start }), { blocks: context }, own);
};

/**
 * @param {Node<any>[]} nodes
 * @param {any} scope
 * @param {any} acc
 */
let run = (nodes, scope, acc) => {
  for (const n of nodes) n(scope, acc);
};

/**
 * What one `#each` walks: the values for an array, the own keys for an object.
 * `arr` is the caller's `Array.isArray`.
 *
 * @param {any} listValue
 * @param {boolean} arr
 * @returns {any[]}
 */
let eachPairs = (listValue, arr) =>
  arr
    ? listValue.slice()
    : listValue && typeof listValue === "object"
      ? Object.keys(listValue)
      : [];

/**
 * Display text for one interpolated value — the scalar rule every edition and
 * the root `text()` join share. A valid `Date` renders as ISO 8601 UTC, where
 * `String(date)` would bake in the host's timezone and locale. Nullish
 * displays empty; everything else is `String(value)`.
 *
 * @param {unknown} value One rendered value.
 * @returns {string} The display text.
 */
export const display = (value) =>
  value instanceof Date && Number.isFinite(value.getTime())
    ? value.toISOString()
    : // Stringifying an arbitrary value is this rule's documented contract.
      // oxlint-disable-next-line typescript/no-base-to-string
      String(value ?? "");

/**
 * Split a template into tokens in one linear pass.
 *
 * @param {string} source
 * @returns {Tok[]}
 */
let lex = (source) => {
  const /** @type {Tok[]} */ tokens = [];
  let i = 0,
    lexTriple = 1;
  /** @param {number} [a] */
  const lexStep = (a = source.indexOf("{{", i)) => {
    if (a < 0) return (tokens.push([0, source.slice(i)]), 0);
    if (a > i) tokens.push([0, source.slice(i, a)]);
    // An opener with no closer is text from its own `{{` on, so the dead-end
    // tail below rewinds to it; the scanned path overwrites this with `end`.
    i = a;
    // A raw opener with no `}}}` left in the source re-reads as a normal tag, so
    // the probe runs a second time with the latch off. That is the last pass —
    // nothing turns the latch back on — which is what keeps the scan O(n).
    let lxRaw = +(source[a + 2] === "{") & lexTriple,
      /** @type {number} */ lxP,
      /** @type {number} */ lxL,
      /** @type {number} */ lxB;
    do {
      lxP = a + 2 + lxRaw;
      lxL = +(source[lxP] === "-");
      lxP += lxL;
      lxB = source.indexOf(lxRaw ? "}}}" : "}}", lxP);
      // oxlint-disable-next-line no-unused-expressions
    } while (lxB < 0 && lxRaw && ((lexTriple = lxRaw = 0), 1));
    if (lxB < 0) return (tokens.push([0, source.slice(i)]), 0);
    const r = +(lxB > lxP) & +(source[lxB - 1] === "-"),
      whole = source.slice(lxP, lxB - r),
      // search returns -1 on all-whitespace, so start sits on the last `{`.
      start = lxP + whole.search(/\S/),
      end = lxB + 2 + lxRaw,
      prev = tokens.at(-1);
    // A leading dash trims the static run it hugs; there is none when this tag
    // opens the source.
    // oxlint-disable-next-line no-unused-expressions
    lxL && prev && prev[0] === 0 && prev[1] && (prev[1] = prev[1].trimEnd());
    tokens.push([2 - lxRaw, whole.trim(), a, end, start]);
    i = end;
    if (r) while (/\s/.test(source[i])) i++;
    return 1;
  };
  while (lexStep());
  return tokens;
};

/**
 * An edition's output: how a text run, an interpolation and (where the edition
 * has one) a raw interpolation append to the accumulator, how a render starts
 * one, and what it returns. `raw` is 0 in editions that reject `{{{ }}}`.
 *
 * @template A The accumulator this edition threads through its nodes.
 * @template T What one render returns.
 * @typedef {[
 *   lit: (text: string) => Node<A>,
 *   val: (expr: (scope: any) => any, tagged: object | undefined) => Node<A>,
 *   raw: ((expr: (scope: any) => any) => Node<A>) | 0,
 *   seed: () => A,
 *   take: (acc: A) => T,
 * ]} Profile
 */

/** @typedef {Parameters<import("./types.js").SjabloonTemplate<unknown>>[2]} CompileOptions */

/**
 * Compile one template for one edition. Every piece of parse state is local to
 * this call, so a `tag` callback may compile other templates.
 *
 * @template A, T
 * @param {Profile<A, T>} profile
 * @param {string} str
 * @param {SjabloonFunctions} [fns]
 * @param {CompileOptions} [opts]
 * @returns {SjabloonRenderer<T>}
 */
let compileTemplate = ([lit, val, raw, seed, take], str, fns, opts) => {
  let { bound: declared = "", tag: tagOf = NO_TAG } = Object(opts);
  // `Array.from`, not a spread: the bundler's transpile turns an iterable
  // spread into a concat that wraps a Set instead of unpacking it.
  const bound = ["$", "@"].concat(Array.from(/** @type {Iterable<string>} */ (declared))),
    source = String(str),
    tokens = lex(source),
    /** @type {Set<string>} */ names = new Set(),
    /** @type {Set<string>} */ functions = new Set(),
    /** @type {SjabloonRead[]} */ reads = [],
    /** @type {((v: any) => any)[]} */ slots = [],
    /**
     * The `#each` blocks open around the expression being compiled, innermost
     * last: the names that hold the item, and where the collection comes from.
     *
     * @type {{ name: string, idx?: string, from: { name: string, path: string[] } | null }[]}
     */
    loops = [],
    /** @type {{ type: string, start: number, end: number }[]} */ blocks = [];
  let i = 0,
    /** @type {Tok} */ last,
    /** @type {any[] | undefined} */ supplied;

  /**
   * Throw a located compile-time diagnostic. `code` is typed to the published
   * union, so one `types.d.ts` omits fails to compile here.
   *
   * @param {string} msg
   * @param {SjabloonErrorCode} code
   * @param {any[]} [t] The token to point at; defaults to an end-of-source point.
   * @returns {never}
   */
  const fault = (msg, code, t = [0, 0, source.length, source.length], start = t[2], end = t[3]) =>
    mint(
      diags,
      SyntaxError,
      msg,
      { code, start, end, blocks: Object.freeze(blocks.slice()) },
      names,
    );

  /**
   * Mint one block frame. Nesting is capped at 256 so a pathological template
   * fails as a deterministic SyntaxError at the offending opener, far below the
   * native stack limit.
   *
   * @param {string} type
   * @param {Tok} t
   */
  const opener = (type, t) => {
    // oxlint-disable-next-line no-unused-expressions
    blocks.length < 256 || fault("Template too deeply nested", "SJABLOON_TOO_DEEP", t);
    return Object.freeze({ type, start: t[2], end: t[3] });
  };

  /**
   * @param {Tok} t
   * @returns {never}
   */
  const unexpected = (t) => fault("Unexpected {{" + t[1] + "}}", "SJABLOON_UNEXPECTED_TAG", t);

  /**
   * Compile one expression and collect its free names, reads and registry
   * functions into this template's.
   *
   * @param {string} expr
   * @param {number} start
   * @returns {(v: any) => any}
   */
  const compileExpr = (expr, start) => {
    const context = Object.freeze(blocks.slice());
    /** @type {ReturnType<typeof compile>} */
    let e;
    try {
      // `SjabloonFunctions` holds `Function`, which TypeScript refuses against
      // xprsn's call signature; widening the public type would change the API.
      e = compile(expr, /** @type {any} */ (fns), { bound });
    } catch (x) {
      translated(x, start, context, names);
    }
    for (const n of e.names) names.add(n);
    for (const r of e.reads) {
      const read = /** @type {SjabloonRead} */ ({
        ...r,
        start: start + r.start,
        end: start + r.end,
      });
      // `@` and the loop variable are the item, so the innermost loop that binds
      // the name decides. Its index variable shadows an outer item of that name.
      const loop = loops.findLast((l) => r.name === "@" || r.name === l.name || r.name === l.idx);
      // oxlint-disable-next-line no-unused-expressions
      loop && r.name !== loop.idx && (read.each = loop.from);
      reads.push(read);
    }
    for (const fn of e.functions) functions.add(fn);
    let ran = /** @type {any} */ (
      (/** @type {any} */ v) => {
        try {
          return e(v);
        } catch (x) {
          // xprsn's `isDiagnostic` is a closure over its store, not a method.
          // oxlint-disable-next-line typescript/unbound-method
          translated(x, start, context, names, e.isDiagnostic);
        }
      }
    );
    ran.functions = e.functions;
    return ran;
  };

  /**
   * The shared else tail of `#if` and `#each`.
   *
   * @param {string} close
   * @param {Node<any>[]} [nodes]
   * @returns {Node<any>[]}
   */
  const elseTail = (close, nodes = []) => {
    // oxlint-disable-next-line no-unused-expressions
    last[1] === "#else" && (nodes = parse([close]));
    return last[1] === close ? nodes : unexpected(last);
  };

  /**
   * One `#if` branch and whatever hangs off it; an `{{#elif}}` link is itself a
   * branch, so the chain tail recurses back in here. The block `opener` mints
   * for one is discarded, never pushed: an elif link is not an extra `#if` frame
   * in diagnostic context and does not count toward the nesting cap.
   *
   * @param {(v: any) => any} cond
   * @param {Node<any>[]} [then]
   * @param {any} [t]
   * @param {any} [els]
   * @returns {Node<any>}
   */
  const branch =
    (
      cond,
      then = parse(["/if", "#elif", "#else"]),
      t = last,
      els = t[1].startsWith("#elif ")
        ? (opener("elif", t), (t = branch(compileExpr(t[1].slice(6), t[4] + 6))), [t])
        : elseTail("/if"),
    ) =>
    (scope, acc) =>
      run(cond(scope) ? then : els, scope, acc);

  /**
   * @param {Tok} t
   * @param {Node<any>[]} nodes
   */
  const parseIf = (t, nodes) => {
    blocks.push(opener("if", t));
    nodes.push(branch(compileExpr(t[1].slice(4), t[4] + 4)));
    blocks.pop();
  };

  /**
   * @param {Tok} t
   * @param {string} tag
   * @param {string} name
   * @param {number} tail Length of `tag` from where the binding starts to its end.
   */
  const checkBinding = (t, tag, name, tail) => {
    const at = t[4] + tag.length - tail;
    // Mirrors the keys xprsn's guard blocks, which it does not export.
    // oxlint-disable-next-line no-unused-expressions
    /^(?:__proto__|constructor|prototype)$/.test(name) &&
      fault("Bad {{" + tag + "}}", "SJABLOON_BLOCKED_BINDING", t, at, at + name.length);
  };

  /**
   * @param {Tok} t
   * @param {Node<any>[]} nodes
   */
  const parseEach = (t, nodes) => {
    const tag = t[1];
    blocks.push(opener("each", t));
    const m =
      /^#each ([\s\S]+) as ((\w+)(?:\s*,\s*(\w+))?)$/.exec(tag) ||
      fault("Bad {{" + tag + "}}", "SJABLOON_EACH_SYNTAX", t);
    const name = m[3],
      idx = m[4];
    checkBinding(t, tag, name, m[2].length);
    const at = reads.length;
    const list = /** @type {any} */ (compileExpr(m[1], t[4] + 6));
    // A collection that is one plain read is the static origin of its items. A
    // read that is itself an outer item resolves to that item's collection.
    const one = reads.length - at === 1 && !list.functions.length ? reads[at] : null;
    loops.push({
      name,
      idx,
      from: one && (one.each !== undefined ? one.each : { name: one.name, path: one.path }),
    });
    const mark = bound.length;
    bound.push(name, "loop");
    if (idx) {
      checkBinding(t, tag, idx, idx.length);
      bound.push(idx);
    }
    const body = parse(["/each", "#else"]);
    loops.pop();
    bound.length = mark;
    const empty = elseTail("/each");
    blocks.pop();
    nodes.push((scope, acc) => {
      const listValue = list(scope),
        arr = Array.isArray(listValue);
      const pairs = eachPairs(listValue, arr);
      if (!pairs.length) return run(empty, scope, acc);
      pairs.forEach((x, j) => {
        const child = Object.create(scope);
        // `x` is the element for an array, the own key to index back through
        // for an object.
        child[name] = child["@"] = arr ? x : listValue[x];
        if (idx) child[idx] = arr ? j : x;
        child.loop = {
          index: j + 1,
          index0: j,
          first: !j,
          last: j === pairs.length - 1,
          length: pairs.length,
        };
        run(body, child, acc);
      });
    });
  };

  /**
   * @param {Tok} t
   * @param {string[]} stops
   * @param {Node<any>[]} nodes
   */
  const takeToken = (t, stops, nodes) => {
    if (!t[0]) {
      // oxlint-disable-next-line no-unused-expressions
      t[1] && nodes.push(lit(t[1]));
    } else if (t[0] < 2) {
      nodes.push(
        (
          raw ||
          fault(
            "Raw {{{" + t[1] + "}}} is not available here; {{ " + t[1] + " }} is already raw",
            "SJABLOON_RAW_TAG",
            t,
          )
        )(compileExpr(t[1], t[4])),
      );
    } else if (stops.includes(t[1].split(" ")[0])) return ((last = t), 1);
    else if (t[1].startsWith("#if ")) parseIf(t, nodes);
    else if (/^#each(?:\s|$)/.test(t[1])) parseEach(t, nodes);
    else if (/^#(?:if|elif|else)(?:\s|$)/.test(t[1])) unexpected(t);
    else if (t[1][0] === "#") fault("Unknown {{" + t[1] + "}}", "SJABLOON_UNKNOWN_BLOCK", t);
    else if (t[1][0] !== "!") {
      // oxlint-disable-next-line no-unused-expressions
      t[1][0] === "/" && unexpected(t);
      // A call-bearing interpolation becomes a slot: an embedder may resolve its
      // value out of band -- a registry function reaching a network cannot be
      // awaited inside an expression -- and hand it back through `scoped`.
      let ex = /** @type {any} */ (compileExpr(t[1], t[4])),
        slot = ex.functions.length ? slots.push(ex) - 1 : -1;
      nodes.push(
        val(
          slot < 0
            ? ex
            : (/** @type {any} */ v) => (supplied && slot in supplied ? supplied[slot] : ex(v)),
          tagOf(t[1]),
        ),
      );
    }
    return 0;
  };

  /**
   * Parse until one of `stops` is reached, or to the end of the token stream.
   *
   * `stops[0]` is the block's closer and the rest its interior tags, which the
   * unclosed diagnostic below reads off the head. Keep the closer first.
   *
   * @param {string[]} stops
   * @returns {Node<any>[]}
   */
  const parse = (stops) => {
    const nodes = /** @type {Node<any>[]} */ ([]);
    for (let t; (t = tokens[i++]);) {
      if (takeToken(t, stops, nodes)) return nodes;
    }
    // oxlint-disable-next-line no-unused-expressions
    stops.length && fault("Missing {{" + stops[0] + "}}", "SJABLOON_UNCLOSED_BLOCK");
    return nodes;
  };

  const nodes = parse([]);
  /**
   * @param {any} values
   * @param {any[]} [supply] One value per `slots` index, replacing that call.
   */
  const scoped = (values, supply) => {
    const acc = seed(),
      outer = supplied;
    // Restored on the way out, so a template rendered from inside this render,
    // this one included, neither sees nor clobbers this render's supply.
    supplied = supply;
    try {
      run(nodes, values, acc);
    } finally {
      supplied = outer;
    }
    return take(acc);
  };
  // Omitting `item` leaves `@` unbound, so `@.x` throws through xprsn's guard.
  const f = (/** @type {any} */ values, /** @type {any} */ anchors) => {
    values = values || EMPTY;
    const r = Object.create(values);
    r["$"] = anchors ? anchors.root : values;
    r["@"] = anchors ? anchors.item : values;
    return scoped(r);
  };
  f.names = Array.from(names);
  f.reads = reads;
  f.functions = Array.from(functions);
  f.slots = /** @type {any} */ (slots);
  f.isDiagnostic = (/** @type {unknown} */ x) => diags.origin(x) === names;
  f.scoped = scoped;
  return f;
};

/**
 * Bind the compiler to an edition's output profile, once per edition at module
 * load.
 *
 * @template A, T
 * @param {Profile<A, T>} profile
 * @returns {{
 *   template: (str: string, funcs?: SjabloonFunctions,
 *     opts?: CompileOptions) => SjabloonRenderer<T>,
 *   render: (str: string, values?: SjabloonValues, funcs?: SjabloonFunctions) => T,
 * }} That edition's API.
 * @throws {SyntaxError} `template` throws on malformed tags, unclosed blocks,
 *   or bad expressions.
 */
export let make = (profile) => {
  /**
   * @param {string} str
   * @param {SjabloonFunctions} [funcs]
   * @param {CompileOptions} [opts]
   */
  const template = (str, funcs, opts) => compileTemplate(profile, str, funcs, opts);
  return { template, render: (str, values, funcs) => template(str, funcs)(values) };
};

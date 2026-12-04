import type { XprsnErrorCode } from "xprsn";
import {
  display,
  isDiagnostic,
  template,
  text,
  type SjabloonBlock,
  type SjabloonDiagnostic,
  type SjabloonErrorCode,
  type SjabloonRead,
  type Token,
} from "../lib/index.js";
import { template as htmlTemplate } from "../lib/html.js";
import { template as textTemplate } from "../lib/text.js";

const render = template("{{ user.name }}");
const tokens: Token[] = render({ user: { name: "Robin" } });
export const joined: string = text(tokens);
export const displayed: string = display(new Date());
export const names: string[] = render.names;
export const reads: SjabloonRead[] = render.reads;
export const functions: string[] = render.functions;

export const markup: string = htmlTemplate("{{ x }}")({ x: 1 });
export const bare: string = textTemplate("{{ x }}")({ x: 1 });
export const anchored: Token[] = render({}, { root: { user: { name: "R" } }, item: {} });
export const scoped: Token[] = render.scoped({ user: { name: "R" } });
export const owned: boolean = render.isDiagnostic(new Error("x"));
export const bound: Token[] = template("{{ run.x }}", undefined, { bound: new Set(["run"]) })({});
export const boundText: string = textTemplate("{{ x }}", undefined, { bound: ["a"] })({ x: 1 });
export const boundHtml: string = htmlTemplate("{{ x }}", undefined, { bound: ["a"] })({ x: 1 });
// A tag's keys are the embedder's own, so the embedder's token type is where
// they are declared: the stream stays `Token[]`, intersected where it is read.
type Fielded = Token & { field?: string };
export const tagged: Fielded[] = template("{{ page.number }}", undefined, {
  tag: (expr: string) => (expr === "page.number" ? { field: expr } : undefined),
})({ page: { number: 1 } });

// @ts-expect-error the root entry renders tokens, not a string
export const wrongRoot: string = template("{{ x }}")({});

// @ts-expect-error the html entry renders a string, not tokens
export const wrongHtml: Token[] = htmlTemplate("{{ x }}")({});

// One shared union across every entry, including the new raw-tag code.
export const codes: SjabloonErrorCode[] = ["SJABLOON_RAW_TAG", "SJABLOON_TOO_DEEP"];

try {
  render();
} catch (error: unknown) {
  if (isDiagnostic(error)) {
    const diagnostic: SjabloonDiagnostic = error;
    // Widened by design: an expression fault carries xprsn's code.
    diagnostic.code satisfies SjabloonErrorCode | XprsnErrorCode;
    diagnostic.start satisfies number;
    diagnostic.end satisfies number;
    const blocks: readonly SjabloonBlock[] = diagnostic.blocks;
    blocks[0]?.type satisfies "if" | "each" | undefined;

    // @ts-expect-error diagnostic positions are readonly
    diagnostic.start = 1;

    // @ts-expect-error diagnostic block context is readonly
    blocks.push({ type: "if", start: 0, end: 1 });
  }
}

/**
 * Type-checks the README's CSV export snippet as a user would compile it:
 * strict TypeScript with the DOM lib and Node's types, against this package.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const root = fileURLToPath(new URL("..", import.meta.url));

function snippetAfter(heading: string): string {
  const readme = readFileSync(join(root, "README.md"), "utf8");
  const at = readme.indexOf(heading);
  expect(at).toBeGreaterThan(-1);
  const m = /```ts\n([\s\S]*?)```/.exec(readme.slice(at));
  expect(m).not.toBeNull();
  return m![1]!;
}

function typeErrors(code: string): string[] {
  const dir = mkdtempSync(join(tmpdir(), "sendurl-readme-"));
  try {
    const file = join(dir, "snippet.ts");
    const imports = code.split("\n").filter((l) => l.startsWith("import "));
    const body = code.split("\n").filter((l) => !l.startsWith("import "));
    const src = [
      ...imports,
      `import type { SendURL } from ${JSON.stringify(join(root, "src/index.js"))};`,
      "declare const sendurl: SendURL;",
      ...body,
      "export {};",
    ].join("\n");
    writeFileSync(file, src);
    const program = ts.createProgram([file], {
      strict: true,
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ESNext,
      moduleResolution: ts.ModuleResolutionKind.Bundler,
      lib: ["lib.es2022.d.ts", "lib.dom.d.ts"],
      types: ["node"],
      typeRoots: [join(root, "node_modules/@types")],
      skipLibCheck: true,
      noEmit: true,
    });
    return ts
      .getPreEmitDiagnostics(program)
      .map((d) => ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("README snippets", () => {
  it("the CSV export example type-checks", () => {
    expect(typeErrors(snippetAfter("#### CSV export"))).toEqual([]);
  }, 30_000);

  it("the checker does catch a bad snippet", () => {
    expect(typeErrors("const n: number = sendurl.baseUrl;").length).toBeGreaterThan(0);
  }, 30_000);
});

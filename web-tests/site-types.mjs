import { readFile } from "node:fs/promises";
import ts from "typescript";

// Node can strip type annotations, but the production site module also declares runtime enums.
const source = await readFile(new URL("../src/packages/site/types/base.ts", import.meta.url), "utf8");
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
});
export const siteTypesUrl = "data:text/javascript," + encodeURIComponent(outputText);

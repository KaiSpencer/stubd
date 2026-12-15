import assert from "node:assert/strict";
import { mkdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { relative, resolve, sep } from "node:path";
import {
  isImportDeclaration,
  SyntaxKind,
  type Node,
} from "typescript/unstable/ast";
import {
  API,
  SymbolFlags,
  type Project,
  type Symbol,
} from "typescript/unstable/sync";

const entries = ["stubd", "stubd/effect"];
assert(process.argv[2], "Expected installed consumer directory");
const consumer = realpathSync(process.argv[2]);
const root = resolve(consumer, "node_modules/stubd") + sep;
const config = resolve(consumer, "api.json");
const probe = resolve(consumer, "api.mts");
writeFileSync(probe, entries.map((name) => `import "${name}";`).join("\n"));
writeFileSync(
  config,
  JSON.stringify({
    compilerOptions: {
      module: "nodenext",
      target: "esnext",
      types: [],
      strict: true,
      noUncheckedSideEffectImports: true,
    },
    files: ["api.mts"],
  }),
);

// Keep declaration spelling, overload order and type-only exports. Follow symbols
// across barrels, stopping at third-party imports and the standard library.
function report({ checker }: Project, entry: Symbol) {
  const modules = new Map<string, string>();
  const seen = new Set<Symbol>();
  const files = new Map<string, Set<Node>>();
  function visit(symbol: Symbol) {
    if (seen.has(symbol)) return;
    seen.add(symbol);
    for (const handle of symbol.declarations) {
      if (!handle.path.includes("/node_modules/stubd/")) continue;
      let node = handle.resolve();
      assert(node);
      const file = node.getSourceFile();
      if (!file.fileName.startsWith(root)) continue;
      const name = relative(root, file.fileName).split(sep).join("/");
      const statements = files.get(name) ?? new Set<Node>();
      files.set(name, statements);
      if (node === file) {
        const members = checker.getExportsOfModule(symbol);
        modules.set(
          name,
          members
            .map((member) => member.name)
            .sort()
            .join(", "),
        );
        for (const statement of file.statements) {
          if (statement.kind === SyntaxKind.ExportDeclaration)
            statements.add(statement);
        }
        for (const member of members) visit(member);
        continue;
      }
      while (node.parent !== file) node = node.parent;
      if (statements.has(node)) continue;
      statements.add(node);
      if (
        node.kind === SyntaxKind.ImportDeclaration ||
        node.kind === SyntaxKind.ExportDeclaration
      )
        continue;
      const references: Node[] = [];
      function collect(child: Node) {
        if (child.kind === SyntaxKind.Identifier) references.push(child);
        child.forEachChild(collect);
      }
      collect(node);
      for (const ref of checker.getSymbolAtLocation(references))
        if (ref) visit(ref);
    }
    if (symbol.flags & SymbolFlags.Alias)
      visit(checker.getAliasedSymbol(symbol));
  }
  visit(entry);
  assert(files.size, "Expected declarations from installed stubd");
  const entryFile = modules.keys().next().value;
  assert(entryFile);
  return (
    [
      entryFile,
      ...[...files.keys()].filter((name) => name !== entryFile).sort(),
    ]
      .map((name) => {
        const statements = [...(files.get(name) ?? [])].sort(
          (a, b) => a.pos - b.pos,
        );
        return (
          `// ${name}\n` +
          (modules.has(name) ? `// Exports: ${modules.get(name)}\n` : "") +
          statements.map((node) => node.getText()).join("\n")
        );
      })
      .join("\n\n")
      .replaceAll("\r\n", "\n") + "\n"
  );
}

const api = new API();
try {
  const project = api
    .updateSnapshot({ openProjects: [config] })
    .getProject(config);
  assert(project);
  const source = project.program.getSourceFile(probe);
  assert(source);
  for (const [index, name] of entries.entries()) {
    const statement = source.statements[index];
    assert(statement);
    assert(isImportDeclaration(statement));
    const entry = project.checker.getSymbolAtLocation(
      statement.moduleSpecifier,
    );
    assert(entry, `Cannot resolve ${name}`);
    const content = report(project, entry);
    const path = "api/" + name.replace("/", "-") + ".api.md";
    const output = "# " + name + "\n\n```ts\n" + content + "```\n";
    if (process.argv.includes("--update")) {
      mkdirSync("api", { recursive: true });
      writeFileSync(path, output);
    } else if (readFileSync(path, "utf8") !== output) {
      console.error(
        `Public API changed in ${path}. Run bun run api:update and review the diff.`,
      );
      process.exitCode = 1;
    }
  }
} finally {
  api.close();
}

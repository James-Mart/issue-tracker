#!/usr/bin/env -S npx tsx
// Static catalog-boundary lint.
//
// Only the pin service (`server/services/model-pins.ts`) reads the SDK model
// catalog; catalog modules (`server/agent-model-slugs.ts`,
// `server/agent-model-slugs-sync.ts`) sit behind it. Anything else importing
// those modules or calling the SDK's model listing bypasses pins.
//
// Run: `npm run lint:catalog-boundary` (also part of `npm test`).

import { readdirSync, readFileSync, statSync } from "fs";
import { dirname, relative, resolve } from "path";
import ts from "typescript";
import { fileURLToPath, pathToFileURL } from "url";

const APP_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const CATALOG_MODULES = new Set([
  "server/agent-model-slugs.ts",
  "server/agent-model-slugs-sync.ts",
]);

/** Modules permitted to import the catalog modules behind the pin service. */
const CATALOG_IMPORT_ALLOWLIST = new Set([
  "server/services/model-pins.ts",
  "server/services/model-pins.test-helpers.ts",
  "server/agent-model-slugs-sync.ts",
  "server/agent-model-slugs-sync.test.ts",
]);

/** Modules permitted to call the SDK's model listing (`listModels` / `Cursor.models.list`). */
const SDK_MODEL_LISTING_ALLOWLIST = new Set([
  "server/agent-model-slugs-sync.ts",
  "server/services/agent-sdk.ts",
]);

export type CatalogBoundaryViolation = {
  file: string;
  kind: "catalog-import" | "sdk-model-listing";
  /** Offending import specifier or call expression. */
  offender: string;
  /** Resolved app-relative catalog module path for `catalog-import`. */
  target?: string;
};

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = resolve(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === "node_modules" || entry === "dist") continue;
      out.push(...walk(full));
    } else if (/\.(ts|tsx)$/.test(entry)) {
      out.push(full);
    }
  }
  return out;
}

function toPosix(relPath: string): string {
  return relPath.replaceAll("\\", "/");
}

function resolveCatalogModule(
  spec: string,
  fromFile: string,
  appDir: string,
): string | null {
  let candidate: string;
  if (spec.startsWith("@server/")) {
    candidate = resolve(appDir, "server", spec.slice("@server/".length));
  } else if (spec.startsWith("@/")) {
    candidate = resolve(appDir, "src", spec.slice("@/".length));
  } else if (spec.startsWith(".")) {
    candidate = resolve(dirname(fromFile), spec);
  } else {
    return null;
  }

  const normalized = toPosix(relative(appDir, candidate)).replace(
    /\.(?:[cm]?js|tsx?)$/,
    "",
  );
  const tsPath = `${normalized}.ts`;
  return CATALOG_MODULES.has(tsPath) ? tsPath : null;
}

function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  for (;;) {
    if (ts.isParenthesizedExpression(current)) {
      current = current.expression;
    } else if (ts.isNonNullExpression(current)) {
      current = current.expression;
    } else if (ts.isAsExpression(current)) {
      current = current.expression;
    } else if (ts.isSatisfiesExpression(current)) {
      current = current.expression;
    } else {
      return current;
    }
  }
}

function accessedPropertyName(expr: ts.Expression): string | null {
  if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
  if (
    ts.isElementAccessExpression(expr) &&
    ts.isStringLiteralLike(expr.argumentExpression)
  ) {
    return expr.argumentExpression.text;
  }
  return null;
}

function sdkModelListingOffender(
  call: ts.CallExpression,
  sourceFile: ts.SourceFile,
  importedSdkModelsNames: ReadonlySet<string>,
): string | null {
  const callee = unwrapExpression(call.expression);

  if (ts.isIdentifier(callee)) {
    if (callee.text === "listModels" || callee.text === "listSdkModels") {
      return `${callee.text}()`;
    }
    return null;
  }

  const prop = accessedPropertyName(callee);
  if (prop === "listModels" || prop === "listSdkModels") {
    return `${callee.getText(sourceFile)}()`;
  }

  if (
    prop === "list" &&
    (ts.isPropertyAccessExpression(callee) ||
      ts.isElementAccessExpression(callee))
  ) {
    const owner = unwrapExpression(callee.expression);
    if (accessedPropertyName(owner) === "models") {
      return `${callee.getText(sourceFile)}()`;
    }
    if (ts.isIdentifier(owner) && importedSdkModelsNames.has(owner.text)) {
      return `${callee.getText(sourceFile)}()`;
    }
  }

  return null;
}

function collectSdkModelsImports(sourceFile: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const stmt of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(stmt) ||
      !ts.isStringLiteral(stmt.moduleSpecifier) ||
      stmt.moduleSpecifier.text !== "@cursor/sdk"
    ) {
      continue;
    }
    const bindings = stmt.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const spec of bindings.elements) {
        const imported = spec.propertyName?.text ?? spec.name.text;
        if (imported === "models") names.add(spec.name.text);
      }
    }
  }
  return names;
}

function inspectFile(
  file: string,
  appDir: string,
): CatalogBoundaryViolation[] {
  const relFile = toPosix(relative(appDir, file));
  const checkImports = !CATALOG_IMPORT_ALLOWLIST.has(relFile);
  const checkSdkCalls = !SDK_MODEL_LISTING_ALLOWLIST.has(relFile);
  if (!checkImports && !checkSdkCalls) return [];

  const src = readFileSync(file, "utf8");
  const scriptKind = file.endsWith(".tsx")
    ? ts.ScriptKind.TSX
    : ts.ScriptKind.TS;
  const sourceFile = ts.createSourceFile(
    file,
    src,
    ts.ScriptTarget.Latest,
    true,
    scriptKind,
  );
  const importedSdkModelsNames = checkSdkCalls
    ? collectSdkModelsImports(sourceFile)
    : new Set<string>();
  const violations: CatalogBoundaryViolation[] = [];

  const recordSpecifier = (spec: string): void => {
    if (!checkImports) return;
    const target = resolveCatalogModule(spec, file, appDir);
    if (target) {
      violations.push({
        file: relFile,
        kind: "catalog-import",
        offender: spec,
        target,
      });
    }
  };

  const visit = (node: ts.Node): void => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      recordSpecifier(node.moduleSpecifier.text);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      recordSpecifier(node.argument.literal.text);
    } else if (ts.isCallExpression(node)) {
      if (
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments.length > 0 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        recordSpecifier(node.arguments[0].text);
      } else if (
        ts.isIdentifier(node.expression) &&
        node.expression.text === "require" &&
        node.arguments.length > 0 &&
        ts.isStringLiteralLike(node.arguments[0])
      ) {
        recordSpecifier(node.arguments[0].text);
      } else if (checkSdkCalls) {
        const offender = sdkModelListingOffender(
          node,
          sourceFile,
          importedSdkModelsNames,
        );
        if (offender) {
          violations.push({
            file: relFile,
            kind: "sdk-model-listing",
            offender,
          });
        }
      }
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return violations;
}

export function collectCatalogBoundaryViolations(
  appDir: string = APP_DIR,
): CatalogBoundaryViolation[] {
  const violations = walk(appDir).flatMap((file) => inspectFile(file, appDir));
  violations.sort(
    (a, b) =>
      a.file.localeCompare(b.file) ||
      a.kind.localeCompare(b.kind) ||
      a.offender.localeCompare(b.offender),
  );
  return violations;
}

function runCli(appDir: string): void {
  const violations = collectCatalogBoundaryViolations(appDir);
  if (violations.length === 0) {
    console.log(
      "catalog-boundary: OK — only the pin service imports catalog modules or calls SDK model listing.",
    );
    process.exit(0);
  }

  console.error(
    `catalog-boundary: ${violations.length} violation(s) outside the pin service.\n` +
      "Catalog modules (server/agent-model-slugs.ts, server/agent-model-slugs-sync.ts) and SDK model listing sit behind the pin service (server/services/model-pins.ts).\n",
  );
  for (const violation of violations) {
    if (violation.kind === "catalog-import") {
      console.error(
        `  ${violation.file}: imports catalog module "${violation.offender}" (${violation.target})`,
      );
    } else {
      console.error(
        `  ${violation.file}: calls SDK model listing "${violation.offender}"`,
      );
    }
  }
  process.exit(1);
}

const isMain =
  process.argv[1] !== undefined &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href;

if (isMain) {
  runCli(APP_DIR);
}

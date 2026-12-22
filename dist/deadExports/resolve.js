/**
 * Resolution of relative module specifiers to files in a known set.
 *
 * @packageDocumentation
 */
import path from "node:path";
const SOURCE_EXTENSIONS = [".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs"];
/** Output extensions that TypeScript source files are imported under (NodeNext style). */
const JS_TO_TS = {
    ".js": [".ts", ".tsx"],
    ".jsx": [".tsx"],
    ".mjs": [".mts"],
    ".cjs": [".cts"],
};
/**
 * Resolve a module specifier written in `from` to a file in `known`.
 *
 * Only relative specifiers are resolved: packages are outside the analysed set.
 * Tries the path as written, the TypeScript source behind a `.js` specifier, each
 * source extension, and a directory `index` file.
 *
 * @param known - POSIX paths of every analysed file.
 * @param from - POSIX path of the importing file.
 * @param specifier - The text of the import.
 * @returns The resolved path, or `undefined` when it is not a known file.
 */
export function resolveSpecifier(known, from, specifier) {
    if (!specifier.startsWith("."))
        return undefined;
    const base = path.posix.normalize(path.posix.join(path.posix.dirname(from), specifier));
    const extension = path.posix.extname(base);
    const stem = base.slice(0, base.length - extension.length);
    const candidates = [
        base,
        ...(JS_TO_TS[extension] ?? []).map((replacement) => stem + replacement),
        ...SOURCE_EXTENSIONS.map((ext) => base + ext),
        ...SOURCE_EXTENSIONS.map((ext) => `${base}/index${ext}`),
    ];
    return candidates.find((candidate) => known.has(candidate));
}

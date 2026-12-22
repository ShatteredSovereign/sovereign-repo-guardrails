/**
 * Resolution of relative module specifiers to files in a known set.
 *
 * @packageDocumentation
 */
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
export declare function resolveSpecifier(known: ReadonlySet<string>, from: string, specifier: string): string | undefined;

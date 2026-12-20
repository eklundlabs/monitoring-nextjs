import { existsSync, readFileSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The lines of code around the line an error came from. */
export type Source = { file: string; line: number; start: number; lines: string[]; frame?: number };

/** How many lines are sent above and below the line that failed. */
const CONTEXT = 5;
const MAX_LINE_LENGTH = 300;
/** A build has a handful of server chunks with the app's own code. */
const MAX_MAPS = 20;
/** How many places in the stack trace are sent with their code. */
const MAX_SOURCES = 8;

type Payload = {
    sources?: string[];
    sourcesContent?: (string | null)[];
    sourceRoot?: string;
    sections?: { map: Payload }[];
};

/** A built file's source map, and a way to read a line of the file itself. */
type Loaded = { map: SourceMap; payload: Payload; code: (line: number) => string };

const maps = new Map<string, Loaded | null>();

/**
 * The code around each line of a stack trace that is the app's own, so the
 * issue shows the lines that failed: where it was thrown first, then each
 * call on the way there. Each says which frame of the stack trace it is. A
 * built file is looked up in the source map next to it, which holds the code
 * as it was written. Next.js writes those maps for server code when it
 * builds with Turbopack, and with webpack when
 * `experimental.serverSourceMaps` is on. Frames whose code can't be read,
 * such as a dependency's, are left out.
 */
export function sourcesAround(stack: string, root: string = process.cwd()): Source[] {
    const sources: Source[] = [];
    const seen = new Set<string>();

    try {
        for (const frame of frames(stack).slice(0, 40)) {
            // Node's own modules
            if (frame.file === undefined || frame.file.startsWith('node:')) {
                continue;
            }

            const file = frame.file.startsWith('file://') ? fileURLToPath(frame.file) : resolve(root, frame.file);

            if (!isOwn(file, root)) {
                continue;
            }

            const source = built(file, root) ? fromMap(file, frame.line, frame.column, root) : fromFile(file, frame.line, root);

            // the bundler's own wrapper around a module maps to the same line again
            if (!source || seen.has(`${source.file}:${source.line}`)) {
                continue;
            }

            seen.add(`${source.file}:${source.line}`);
            sources.push({ ...source, frame: frame.index });

            if (sources.length === MAX_SOURCES) {
                break;
            }
        }
    } catch {
        // an issue without its code is still an issue
    }

    return sources;
}

/** Every "at" line of a stack trace, in order, with its place when it names one. */
function frames(stack: string): { index: number; file?: string; line: number; column: number }[] {
    const found = [];

    for (const text of stack.split('\n')) {
        if (!text.trim().startsWith('at ')) {
            continue;
        }

        const match = /^\s*at .*?\(?((?:file:\/\/)?[^()\s]+):(\d+):(\d+)\)?$/.exec(text);

        found.push({ index: found.length, file: match?.[1], line: Number(match?.[2] ?? 0), column: Number(match?.[3] ?? 0) });
    }

    return found;
}

/** The app's own code: inside its folder, and not a dependency or Node itself. */
function isOwn(file: string, root: string): boolean {
    const path = relative(root, file);

    return !path.startsWith('..') && !isAbsolute(path) && !path.split(sep).includes('node_modules');
}

function built(file: string, root: string): boolean {
    return relative(root, file).split(sep)[0] === '.next';
}

function fromMap(file: string, line: number, column: number, root: string): Source | undefined {
    const loaded = load(file);
    const entry = loaded?.map.findEntry(line - 1, column - 1) as { generatedLine?: number; generatedColumn?: number; originalSource?: string; originalLine?: number } | undefined;

    if (!loaded || typeof entry?.originalSource !== 'string' || typeof entry.originalLine !== 'number') {
        return undefined;
    }

    // A minifier that inlines a function turns its call into
    // `function(a){...}(c)`, and that call has no place of its own in the
    // map: the entry found is the end of the inlined function, which isn't
    // where the call is. So a frame that comes right after a function's
    // closing bracket goes without code.
    if (entry.generatedLine !== line - 1 || entry.generatedColumn === undefined) {
        return undefined;
    }

    if (loaded.code(line - 1).slice(entry.generatedColumn, column - 1).includes('}')) {
        return undefined;
    }

    const original = originalPath(entry.originalSource, file, root);

    // a frame of a dependency that was bundled into the app's chunk
    if (!isOwn(original, root)) {
        return undefined;
    }

    const content = contentOf(loaded.payload, entry.originalSource) ?? read(original);

    return content === undefined ? undefined : around(content, entry.originalLine + 1, relative(root, original));
}

/**
 * Where a source the map names is on disk. Turbopack names it by its path
 * from the built file, and webpack as webpack://<package>/<path in the app>.
 */
function originalPath(source: string, built: string, root: string): string {
    if (source.startsWith('file://')) {
        return fileURLToPath(source);
    }

    const webpack = /^webpack:\/\/[^/]*\/(.*?)(\?.*)?$/.exec(source);

    return webpack ? resolve(root, webpack[1]) : resolve(dirname(built), source);
}

function fromFile(file: string, line: number, root: string): Source | undefined {
    const content = read(file);

    return content === undefined ? undefined : around(content, line, relative(root, file));
}

function load(file: string): Loaded | null {
    const path = `${file}.map`;

    if (!maps.has(path)) {
        if (maps.size >= MAX_MAPS) {
            maps.clear();
        }

        let loaded = null;
        if (existsSync(path)) {
            const payload = JSON.parse(readFileSync(path, 'utf8')) as Payload;
            let lines: string[] | undefined;
            loaded = {
                map: new SourceMap(payload as ConstructorParameters<typeof SourceMap>[0]),
                payload,
                code: (line: number) => (lines ??= readFileSync(file, 'utf8').split('\n'))[line] ?? '',
            };
        }
        maps.set(path, loaded);
    }

    return maps.get(path) ?? null;
}

/** The code of one source as the map holds it, when it does. */
function contentOf(payload: Payload, source: string): string | undefined {
    for (const part of payload.sections ? payload.sections.map((section) => section.map) : [payload]) {
        const index = (part.sources ?? []).findIndex((name) => name === source || (part.sourceRoot ?? '') + name === source);
        const content = index === -1 ? null : part.sourcesContent?.[index];

        if (typeof content === 'string') {
            return content;
        }
    }

    return undefined;
}

function read(file: string): string | undefined {
    return existsSync(file) ? readFileSync(file, 'utf8') : undefined;
}

function around(content: string, line: number, file: string): Source | undefined {
    const all = content.split(/\r?\n/);
    const failed = all[line - 1];

    // a line this long is minified code, which shows nothing
    if (failed === undefined || failed.length > MAX_LINE_LENGTH) {
        return undefined;
    }

    const start = Math.max(1, line - CONTEXT);

    return {
        file: file.split(sep).join('/'),
        line,
        start,
        lines: all.slice(start - 1, line + CONTEXT).map((text) => text.slice(0, MAX_LINE_LENGTH)),
    };
}

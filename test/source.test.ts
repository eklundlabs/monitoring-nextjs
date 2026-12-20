import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { exceptionAttributes, setSourceReader } from '../src/errors.js';
import { sourcesAround } from '../src/source.js';

function app(files: Record<string, string>): string {
    const root = mkdtempSync(join(tmpdir(), 'monitoring-source-'));

    for (const [path, content] of Object.entries(files)) {
        mkdirSync(join(root, path, '..'), { recursive: true });
        writeFileSync(join(root, path), content);
    }

    return root;
}

const PAY = ['export function pay(card: Card) {', '    if (!card.ok) {', "        throw new Error('Card declined');", '    }', '    return charge(card);', '}', ''].join('\n');
const LONG = Array.from({ length: 30 }, (_, i) => `const line${i + 1} = ${i + 1};`);

describe('the code around an error', () => {
    it('is read from the file a frame names, five lines each way', () => {
        const root = app({ 'app/long.ts': LONG.join('\n') });

        expect(sourcesAround(`Error: a\n    at run (${root}/app/long.ts:12:7)`, root)).toEqual([
            // lines 7 to 17
            { file: 'app/long.ts', line: 12, start: 7, lines: LONG.slice(6, 17), frame: 0 },
        ]);
    });

    it('stops at the start and the end of the file', () => {
        const root = app({ 'app/pay.ts': PAY });

        expect(sourcesAround(`Error: Card declined\n    at pay (${root}/app/pay.ts:3:15)`, root)).toEqual([
            { file: 'app/pay.ts', line: 3, start: 1, lines: PAY.split('\n'), frame: 0 },
        ]);
    });

    it('comes for every frame in the app, numbered as the stack trace lists them', () => {
        const root = app({ 'app/pay.ts': PAY, 'app/long.ts': LONG.join('\n'), 'node_modules/pg/index.js': 'throw 1' });
        const stack = [
            'error: no database',
            `    at ${root}/node_modules/pg/index.js:1:1`,
            '    at process.processTicksAndRejections (node:internal/process/task_queues:104:5)',
            '    at new Promise (<anonymous>)',
            `    at async pay (file://${root}/app/pay.ts:5:12)`,
            `    at async run (${root}/app/long.ts:20:3)`,
        ].join('\n');

        expect(sourcesAround(stack, root).map(({ file, line, frame }) => ({ file, line, frame }))).toEqual([
            { file: 'app/pay.ts', line: 5, frame: 3 },
            { file: 'app/long.ts', line: 20, frame: 4 },
        ]);
    });

    it('keeps the first eight places, and each line once', () => {
        const root = app({ 'app/long.ts': LONG.join('\n') });
        const stack = ['Error: a', ...[1, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((line) => `    at step (${root}/app/long.ts:${line}:1)`)].join('\n');

        expect(sourcesAround(stack, root).map(({ line, frame }) => [line, frame])).toEqual([[1, 0], [2, 2], [3, 3], [4, 4], [5, 5], [6, 6], [7, 7], [8, 8]]);
    });

    it('is looked up in the source map of a built file', () => {
        const root = app({
            // one long line, as a bundler writes it
            '.next/server/chunks/a.js': 'x'.repeat(5000),
            // the start of the built file is line 3 of app/pay.ts
            '.next/server/chunks/a.js.map': JSON.stringify({ version: 3, sources: ['../../../app/pay.ts'], sourcesContent: [PAY], names: [], mappings: 'AAEA' }),
        });

        expect(sourcesAround(`Error: Card declined\n    at ${root}/.next/server/chunks/a.js:1:125`, root)).toEqual([
            { file: 'app/pay.ts', line: 3, start: 1, lines: PAY.split('\n'), frame: 0 },
        ]);
    });

    it('is left out for built code without a source map', () => {
        const root = app({ '.next/server/chunks/a.js': 'x'.repeat(5000) });

        expect(sourcesAround(`Error: Card declined\n    at ${root}/.next/server/chunks/a.js:1:125`, root)).toEqual([]);
    });

    it('is left out for a minified line and for a line the file does not have', () => {
        const root = app({ 'lib/min.js': 'x'.repeat(5000), 'app/pay.ts': PAY });

        expect(sourcesAround(`Error: a\n    at ${root}/lib/min.js:1:400`, root)).toEqual([]);
        expect(sourcesAround(`Error: a\n    at ${root}/app/pay.ts:40:1`, root)).toEqual([]);
    });

    it('is left out for the call of a function a minifier inlined, which has no place in the map', () => {
        // column 0 is line 3 of app/pay.ts and column 40 is line 5
        const map = JSON.stringify({ version: 3, sources: ['../../../app/pay.ts'], sourcesContent: [PAY], names: [], mappings: 'AAEA,wCAEA' });
        const built = (between: string) => `${'x'.repeat(40)}return a.price${between}(c)*c.quantity`;
        const root = app({
            '.next/server/chunks/inlined.js': built('}'),
            '.next/server/chunks/inlined.js.map': map,
            '.next/server/chunks/called.js': built(')'),
            '.next/server/chunks/called.js.map': map,
        });
        // both frames are at the "(" after "return a.price" and one more character
        const at = (file: string) => `Error: a\n    at ${root}/.next/server/chunks/${file}:1:56`;

        expect(sourcesAround(at('inlined.js'), root)).toEqual([]);
        expect(sourcesAround(at('called.js'), root).map(({ line, frame }) => [line, frame])).toEqual([[5, 0]]);
    });

    it('reads the names webpack gives the files in its source maps', () => {
        const root = app({
            '.next/server/app/api/pay/route.js': 'x'.repeat(5000),
            '.next/server/app/api/pay/route.js.map': JSON.stringify({
                version: 3,
                sources: ['webpack://shop/./app/pay.ts', 'webpack://shop/./node_modules/pg/index.js?a1b2'],
                sourcesContent: [PAY, 'throw 1'],
                names: [],
                // column 0 is line 3 of the first source, column 40 is line 1 of the second
                mappings: 'AAEA,wCCFA',
            }),
        });
        const stack = `Error: a\n    at ${root}/.next/server/app/api/pay/route.js:1:41\n    at ${root}/.next/server/app/api/pay/route.js:1:1`;

        expect(sourcesAround(stack, root).map(({ file, line, frame }) => ({ file, line, frame }))).toEqual([{ file: 'app/pay.ts', line: 3, frame: 1 }]);
    });

    it('is sent with the exception when the runtime can read files', () => {
        const root = app({ 'app/pay.ts': PAY });
        const error = Object.assign(new Error('Card declined'), { stack: `Error: Card declined\n    at pay (${root}/app/pay.ts:3:15)` });

        expect(exceptionAttributes(error)).not.toHaveProperty('eklundlabs.sources');

        setSourceReader((stack) => sourcesAround(stack, root));
        try {
            expect(JSON.parse(String(exceptionAttributes(error)['eklundlabs.sources']))).toMatchObject([{ file: 'app/pay.ts', line: 3, frame: 0 }]);
        } finally {
            setSourceReader(undefined);
        }
    });
});

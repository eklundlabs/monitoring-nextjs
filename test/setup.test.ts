import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentEnvVariable, ensureInstrumentation, envLocalIgnored, isNextApp, setEnvVariable } from '../src/setup.js';

function app(files: Record<string, string> = {}): string {
    const dir = mkdtempSync(join(tmpdir(), 'app-'));

    for (const [path, content] of Object.entries(files)) {
        mkdirSync(join(dir, path, '..'), { recursive: true });
        writeFileSync(join(dir, path), content);
    }

    return dir;
}

describe('setting up an app', () => {
    it('replaces a variable in .env.local and keeps the other lines', () => {
        const dir = app({ '.env.local': 'DATABASE_URL=postgres://x\nEKLUNDLABS_MONITORING_KEY=elm_old' });

        setEnvVariable(join(dir, '.env.local'), 'EKLUNDLABS_MONITORING_KEY', 'elm_new');
        setEnvVariable(join(dir, '.env.local'), 'EKLUNDLABS_MONITORING_URL', 'http://monitoring.test');

        expect(readFileSync(join(dir, '.env.local'), 'utf8')).toBe(
            'DATABASE_URL=postgres://x\nEKLUNDLABS_MONITORING_KEY=elm_new\nEKLUNDLABS_MONITORING_URL=http://monitoring.test\n',
        );
    });

    it('lists the key in .env.example without its value, only if the app has one', () => {
        expect(documentEnvVariable(app(), 'EKLUNDLABS_MONITORING_KEY')).toBe(false);

        const dir = app({ '.env.example': 'DATABASE_URL=\n' });
        expect(documentEnvVariable(dir, 'EKLUNDLABS_MONITORING_KEY')).toBe(true);
        expect(documentEnvVariable(dir, 'EKLUNDLABS_MONITORING_KEY')).toBe(false);
        expect(readFileSync(join(dir, '.env.example'), 'utf8')).toBe('DATABASE_URL=\nEKLUNDLABS_MONITORING_KEY=\n');
    });

    it('creates instrumentation.ts next to the app folder', () => {
        const root = app({ 'tsconfig.json': '{}', 'app/page.tsx': '' });
        expect(ensureInstrumentation(root)).toEqual({ status: 'created', path: join(root, 'instrumentation.ts') });

        const src = app({ 'src/app/page.jsx': '' });
        expect(ensureInstrumentation(src)).toEqual({ status: 'created', path: join(src, 'src/instrumentation.js') });
        expect(readFileSync(join(src, 'src/instrumentation.js'), 'utf8')).toContain('export { register, onRequestError }');
        expect(ensureInstrumentation(src).status).toBe('present');
    });

    it('leaves an instrumentation.ts the app already has alone', () => {
        const dir = app({ 'instrumentation.ts': 'export function register() {}\n' });

        expect(ensureInstrumentation(dir).status).toBe('conflict');
        expect(readFileSync(join(dir, 'instrumentation.ts'), 'utf8')).toBe('export function register() {}\n');
    });

    it('knows a Next.js app and whether .env.local stays out of git', () => {
        expect(isNextApp(app({ 'package.json': '{"dependencies":{"next":"16.0.0"}}' }))).toBe(true);
        expect(isNextApp(app({ 'package.json': '{"dependencies":{"react":"19"}}' }))).toBe(false);
        expect(envLocalIgnored(app({ '.gitignore': 'node_modules\n.env*\n' }))).toBe(true);
        expect(envLocalIgnored(app({ '.gitignore': 'node_modules\n' }))).toBe(false);
    });
});

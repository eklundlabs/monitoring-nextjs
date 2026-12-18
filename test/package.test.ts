import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadEnvFiles } from '../src/env-files.js';
import { VERSION } from '../src/version.js';

describe('package', () => {
    it('reports the version it is published as', () => {
        expect(VERSION).toBe(JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version);
    });

    it('reads .env files the way Next.js does, without overriding what is set', () => {
        const dir = mkdtempSync(join(tmpdir(), 'env-'));
        writeFileSync(join(dir, '.env.local'), 'EKLUNDLABS_MONITORING_KEY="elm_local" # copied\nexport A=1\n');
        writeFileSync(join(dir, '.env'), 'EKLUNDLABS_MONITORING_KEY=elm_shared\nB=two words # note\n');
        const env: Record<string, string | undefined> = { A: 'set' };

        loadEnvFiles(dir, env);

        expect(env).toEqual({ A: 'set', EKLUNDLABS_MONITORING_KEY: 'elm_local', B: 'two words' });
    });
});

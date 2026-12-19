#!/usr/bin/env node
import { existsSync, readFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, relative } from 'node:path';
import { DEFAULT_URL } from './core.js';
import { detectSource } from './detect.js';
import { loadEnvFiles } from './env-files.js';
import { documentEnvVariable, ensureInstrumentation, envLocalIgnored, isNextApp, setEnvVariable } from './setup.js';
import { VERSION } from './version.js';

function nextVersion(dir: string): string | undefined {
    try {
        return JSON.parse(readFileSync(join(dir, 'node_modules/next/package.json'), 'utf8')).version;
    } catch {
        return undefined;
    }
}

function hasInstrumentation(dir: string): boolean {
    return ['', 'src/'].some((folder) =>
        ['ts', 'js', 'mjs'].some((ext) => {
            const path = join(dir, `${folder}instrumentation.${ext}`);

            return existsSync(path) && readFileSync(path, 'utf8').includes('@eklundlabs/monitoring-nextjs');
        }),
    );
}

function option(args: string[], name: string): string | undefined {
    const prefix = `--${name}=`;

    return args.find((arg) => arg.startsWith(prefix))?.slice(prefix.length);
}

async function ping(dir: string, url: string, key: string): Promise<number> {
    const source = detectSource(process.env);
    console.log(`Sending a test ping to ${url}`);

    let response: Response;
    try {
        response = await fetch(`${url}/ingest/ping`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
                app: source.app,
                env: source.env,
                host: source.host ?? hostname(),
                stack: 'nextjs',
                node: process.versions.node,
                next: nextVersion(dir),
                package: VERSION,
                sdk: `monitoring-nextjs@${VERSION}`,
            }),
            signal: AbortSignal.timeout(6000),
        });
    } catch (error) {
        console.error(`✗ Could not reach ${url}: ${error instanceof Error ? error.message : error}. Check EKLUNDLABS_MONITORING_URL.`);
        return 1;
    }

    const body = (await response.json().catch(() => ({}))) as { error?: string; site?: { name?: string } };

    if (response.ok) {
        console.log(`✓ Connection established. This app reports to the site "${body.site?.name ?? 'your site'}".`);
        return 0;
    }

    if (response.status === 401) {
        console.error('✗ Eklund Labs Monitoring rejected the key. Copy it again from the site’s page in the dashboard.');
        return 1;
    }

    console.error(`✗ Eklund Labs Monitoring answered ${response.status}${body.error ? `: ${body.error}` : ''}.`);
    return 1;
}

async function test(dir: string): Promise<number> {
    loadEnvFiles(dir, process.env);

    const key = process.env.EKLUNDLABS_MONITORING_KEY;
    const url = (process.env.EKLUNDLABS_MONITORING_URL ?? DEFAULT_URL).replace(/\/+$/, '');

    if (!key) {
        console.error('✗ EKLUNDLABS_MONITORING_KEY is not set. Copy the key from the site’s page in the dashboard into .env.local, and into your host’s environment variables.');
        return 1;
    }

    if (!hasInstrumentation(dir)) {
        console.warn("! No instrumentation.ts that uses @eklundlabs/monitoring-nextjs was found. Add one next to your app folder:\n\n    export { register, onRequestError } from '@eklundlabs/monitoring-nextjs';\n");
    }

    return ping(dir, url, key);
}

/**
 * What a coding agent runs with the one-time setup code from Monitoring:
 * trades it for the site's key, writes the key to .env.local, adds
 * instrumentation.ts and sends a test ping.
 */
async function install(dir: string, code: string | undefined, args: string[]): Promise<number> {
    if (!code || !code.startsWith('elms_')) {
        console.error('✗ Pass the setup code from Monitoring: npx eklundlabs-monitoring install elms_…');
        return 1;
    }

    if (!isNextApp(dir)) {
        console.error('✗ This folder has no package.json with next in its dependencies. Run this in the root of a Next.js app.');
        return 1;
    }

    const url = (option(args, 'url') ?? DEFAULT_URL).replace(/\/+$/, '');

    let response: Response;
    try {
        response = await fetch(`${url}/ingest/setup`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({ code }),
            signal: AbortSignal.timeout(6000),
        });
    } catch (error) {
        console.error(`✗ Could not reach ${url}: ${error instanceof Error ? error.message : error}.`);
        return 1;
    }

    const body = (await response.json().catch(() => ({}))) as { key?: string; error?: string; site?: { name?: string } };

    if (!response.ok || !body.key) {
        console.error(`✗ ${body.error ?? `Monitoring answered ${response.status}`}.`);
        return 1;
    }

    const envFile = join(dir, '.env.local');
    setEnvVariable(envFile, 'EKLUNDLABS_MONITORING_KEY', body.key);
    if (url !== DEFAULT_URL) {
        setEnvVariable(envFile, 'EKLUNDLABS_MONITORING_URL', url);
    }
    console.log(`✓ Wrote the key for "${body.site?.name ?? 'your site'}" to .env.local`);

    if (!envLocalIgnored(dir)) {
        console.warn('! .env.local is not in .gitignore. Add it, so the key is never committed.');
    }

    if (documentEnvVariable(dir, 'EKLUNDLABS_MONITORING_KEY')) {
        console.log('✓ Listed EKLUNDLABS_MONITORING_KEY in .env.example');
    }

    const instrumentation = ensureInstrumentation(dir);
    const file = relative(dir, instrumentation.path);

    if (instrumentation.status === 'created') {
        console.log(`✓ Created ${file}`);
    } else if (instrumentation.status === 'conflict') {
        console.warn(`! ${file} already exists. Export register and onRequestError from the package in it, calling your own register code from there as well:\n\n    ${instrumentation.line}\n`);
    }

    process.env.EKLUNDLABS_MONITORING_KEY = body.key;

    return ping(dir, url, body.key);
}

const [command, ...args] = process.argv.slice(2);
const dir = process.cwd();

if (command === 'test') {
    test(dir).then((code) => process.exit(code));
} else if (command === 'install') {
    install(dir, args.find((arg) => !arg.startsWith('--')), args).then((code) => process.exit(code));
} else {
    console.log(`Usage:
  npx eklundlabs-monitoring install <setup code>   Connect this app with a setup code from Monitoring
  npx eklundlabs-monitoring test                   Check that this app can reach Monitoring with its key`);
    process.exit(command === undefined || command === 'help' ? 0 : 1);
}

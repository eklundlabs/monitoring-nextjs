import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const EXPORT_LINE = "export { register, onRequestError } from '@eklundlabs/monitoring-nextjs';";

/**
 * Sets a variable in a .env file, replacing it if it's there and adding it
 * at the end if it isn't. Other lines stay as they are.
 */
export function setEnvVariable(path: string, name: string, value: string): void {
    const line = `${name}=${value}`;
    const content = existsSync(path) ? readFileSync(path, 'utf8') : '';
    const pattern = new RegExp(`^\\s*(?:export\\s+)?${name}\\s*=.*$`, 'm');

    if (pattern.test(content)) {
        writeFileSync(path, content.replace(pattern, line));
        return;
    }

    writeFileSync(path, `${content}${content === '' || content.endsWith('\n') ? '' : '\n'}${line}\n`);
}

/** Lists the variable in .env.example, without its value, if the app has one. */
export function documentEnvVariable(dir: string, name: string): boolean {
    const path = join(dir, '.env.example');

    if (!existsSync(path) || new RegExp(`^\\s*${name}\\s*=`, 'm').test(readFileSync(path, 'utf8'))) {
        return false;
    }

    setEnvVariable(path, name, '');
    return true;
}

export type InstrumentationResult =
    | { status: 'created'; path: string }
    | { status: 'present'; path: string }
    | { status: 'conflict'; path: string; line: string };

/**
 * Where Next.js looks for instrumentation.ts: next to the app or pages
 * folder, which is in src/ for apps that use it.
 */
export function ensureInstrumentation(dir: string): InstrumentationResult {
    const folder = ['src/app', 'src/pages'].some((path) => existsSync(join(dir, path))) ? 'src/' : '';

    for (const ext of ['ts', 'js', 'mjs']) {
        const path = join(dir, `${folder}instrumentation.${ext}`);

        if (!existsSync(path)) {
            continue;
        }

        return readFileSync(path, 'utf8').includes('@eklundlabs/monitoring-nextjs')
            ? { status: 'present', path }
            : { status: 'conflict', path, line: EXPORT_LINE };
    }

    const path = join(dir, `${folder}instrumentation.${existsSync(join(dir, 'tsconfig.json')) ? 'ts' : 'js'}`);
    writeFileSync(path, `${EXPORT_LINE}\n`);

    return { status: 'created', path };
}

/** Whether git would leave .env.local out, as a new Next.js app's .gitignore does. */
export function envLocalIgnored(dir: string): boolean {
    const path = join(dir, '.gitignore');

    if (!existsSync(path)) {
        return false;
    }

    return readFileSync(path, 'utf8')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .some((line) => ['.env.local', '.env*.local', '.env*', '.env.*', '*.local'].includes(line) || line === '/.env.local' || line === '/.env*');
}

export function isNextApp(dir: string): boolean {
    try {
        const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8'));

        return Boolean(pkg.dependencies?.next ?? pkg.devDependencies?.next);
    } catch {
        return false;
    }
}

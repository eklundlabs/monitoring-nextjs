import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

/**
 * Reads the .env files Next.js reads, without overriding variables that are
 * already set, so the test sees the same key as the app.
 */
export function loadEnvFiles(dir: string, env: Record<string, string | undefined>): void {
    for (const file of ['.env.local', '.env.production.local', '.env.production', '.env']) {
        const path = join(dir, file);

        if (!existsSync(path)) {
            continue;
        }

        for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
            const match = line.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/);

            if (!match || env[match[1]] !== undefined) {
                continue;
            }

            let value = match[2];
            const quoted = value.match(/^(['"])(.*?)\1(?:\s+#.*)?$/);
            value = quoted ? quoted[2] : value.replace(/\s+#.*$/, '');
            env[match[1]] = value;
        }
    }
}

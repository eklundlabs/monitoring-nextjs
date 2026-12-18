import { type MonitoringOptions, start } from './core.js';

export { onRequestError, type MonitoringOptions } from './core.js';
export type { LogCapture } from './logs.js';
export { setUser } from './user.js';

/**
 * Queries are recorded for the pg and mysql2 drivers, which covers Drizzle,
 * Kysely and Knex on top of them. Prisma has its own instrumentation, which
 * can be passed in `instrumentations`.
 */
async function nodeInstrumentations() {
    const [{ PgInstrumentation }, { MySQL2Instrumentation }] = await Promise.all([
        import('@opentelemetry/instrumentation-pg'),
        import('@opentelemetry/instrumentation-mysql2'),
    ]);

    return [new PgInstrumentation(), new MySQL2Instrumentation()];
}

/**
 * Starts monitoring with options. In instrumentation.ts:
 *
 * ```ts
 * import { registerMonitoring } from '@eklundlabs/monitoring-nextjs';
 * export { onRequestError } from '@eklundlabs/monitoring-nextjs';
 *
 * export function register() {
 *     return registerMonitoring({ app: 'shop' });
 * }
 * ```
 */
export function registerMonitoring(options: MonitoringOptions = {}): Promise<void> {
    return start(options, process.env.NEXT_RUNTIME === 'edge' ? async () => [] : nodeInstrumentations);
}

/**
 * Starts monitoring configured from environment variables. In
 * instrumentation.ts:
 *
 * ```ts
 * export { register, onRequestError } from '@eklundlabs/monitoring-nextjs';
 * ```
 */
export function register(): Promise<void> {
    return registerMonitoring();
}

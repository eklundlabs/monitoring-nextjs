import { context, trace } from '@opentelemetry/api';
import { exceptionAttributes, isErrorLike } from './errors.js';
import { recentRequests } from './processor.js';

/** Which console calls are recorded: warnings and errors, everything, or none. */
export type LogCapture = 'warn' | 'all' | false;

/** Console methods and the log level each is stored with, as in Laravel. */
const LEVELS = {
    debug: 'debug',
    log: 'info',
    info: 'info',
    warn: 'warning',
    error: 'error',
} as const;

type Method = keyof typeof LEVELS;

export const MAX_LINES_PER_REQUEST = 100;

export const MAX_LINE_LENGTH = 1000;

/** What Next.js starts the errors it prints with. */
const NEXT_ERROR_MARK = '⨯';

const PATCHED = Symbol.for('@eklundlabs/monitoring-nextjs/console');

let recording = false;

/**
 * The log setting from the option, then EKLUNDLABS_MONITORING_LOGS.
 */
export function logCapture(option: LogCapture | undefined, env: Record<string, string | undefined>): LogCapture {
    if (option !== undefined) {
        return option;
    }

    const value = env.EKLUNDLABS_MONITORING_LOGS?.trim().toLowerCase();

    if (value === 'all') {
        return 'all';
    }

    return value === 'false' || value === 'off' || value === 'none' ? false : 'warn';
}

/**
 * Records console calls made while a request is handled, as lines of that
 * request's trace. The console still prints as before.
 */
export function captureConsole(capture: LogCapture): void {
    const g = globalThis as typeof globalThis & Record<symbol, unknown>;

    if (capture === false || g[PATCHED]) {
        return;
    }

    g[PATCHED] = true;

    const methods: Method[] = capture === 'all' ? ['debug', 'log', 'info', 'warn', 'error'] : ['warn', 'error'];

    for (const method of methods) {
        const original = console[method];

        if (typeof original !== 'function') {
            continue;
        }

        console[method] = function (this: Console, ...args: unknown[]) {
            record(LEVELS[method], args);

            return original.apply(this, args);
        };
    }
}

/**
 * One line on the request it was logged in. A request records at most
 * MAX_LINES_PER_REQUEST lines, then says that the rest were left out.
 */
export function record(level: string, args: unknown[]): void {
    if (recording) {
        return;
    }

    recording = true;

    try {
        const active = trace.getActiveSpan();
        const requests = recentRequests();
        const traceId = active?.spanContext().traceId;
        const count = traceId === undefined ? undefined : requests.get(traceId);

        if (active === undefined || traceId === undefined || count === undefined || count > MAX_LINES_PER_REQUEST) {
            return;
        }

        requests.set(traceId, count + 1);

        // console.error('Sync failed', error) is how a caught error is usually
        // reported, and how Next.js prints the ones it catches: the error is
        // kept as an exception, with its type and stack, rather than as text
        const error = level === 'error' && count < MAX_LINES_PER_REQUEST ? thrown(args) : undefined;
        const name = error === undefined ? 'log' : 'exception';
        const attributes =
            error !== undefined
                ? exceptionAttributes(error.value)
                : count === MAX_LINES_PER_REQUEST
                  ? { 'log.level': 'notice', 'log.message': `More log lines were left out: a request keeps ${MAX_LINES_PER_REQUEST}.` }
                  : { 'log.level': level, 'log.message': truncate(format(args)) };

        if (active.isRecording()) {
            active.addEvent(name, attributes);

            return;
        }

        // after() runs once the request's span has ended: the line gets a
        // span of its own in the same trace.
        const span = trace.getTracer('@eklundlabs/monitoring-nextjs').startSpan(name, {}, context.active());
        span.addEvent(name, attributes);
        span.end();
    } catch {
        // logging must never break the app
    } finally {
        recording = false;
    }
}

/**
 * The error a console.error call is about, if any: an Error among its
 * arguments, or what Next.js prints after "⨯" when something that isn't an
 * Error was thrown.
 */
function thrown(args: unknown[]): { value: unknown } | undefined {
    const error = args.find(isErrorLike);

    if (error !== undefined) {
        return { value: error };
    }

    // the mark is colored on a terminal, and comes alone or in front of the text
    const first = typeof args[0] === 'string' ? args[0].replace(/\u001b\[[0-9;]*m/g, '').trim() : '';

    if (first === NEXT_ERROR_MARK && args.length > 1) {
        return { value: format(args.slice(1)) };
    }

    if (first.startsWith(`${NEXT_ERROR_MARK} `)) {
        return { value: format([first.slice(NEXT_ERROR_MARK.length + 1), ...args.slice(1)]) };
    }

    return undefined;
}

function truncate(line: string): string {
    return line.length > MAX_LINE_LENGTH ? `${line.slice(0, MAX_LINE_LENGTH - 1)}…` : line;
}

/**
 * Console arguments as one line, roughly as Node prints them: %s, %d, %i,
 * %f, %j, %o and %O in a leading string are filled in, errors show their
 * stack and other values are JSON.
 */
export function format(args: unknown[]): string {
    const rest = [...args];
    let first = '';

    if (typeof rest[0] === 'string') {
        first = (rest.shift() as string).replace(/%([sdifjoO%])/g, (match, type: string) => {
            if (type === '%') {
                return '%';
            }

            if (rest.length === 0) {
                return match;
            }

            const value = rest.shift();

            switch (type) {
                case 's':
                    return typeof value === 'string' ? value : stringify(value);
                case 'd':
                case 'i':
                    return String(type === 'i' ? Number.parseInt(String(value), 10) : Number(value));
                case 'f':
                    return String(Number.parseFloat(String(value)));
                default:
                    return stringify(value);
            }
        });
    }

    return [first, ...rest.map((value) => (typeof value === 'string' ? value : stringify(value)))].filter((part, i) => i > 0 || part !== '').join(' ');
}

function stringify(value: unknown): string {
    if (isErrorLike(value)) {
        return typeof value.stack === 'string' ? value.stack : `${String(value.name ?? 'Error')}: ${value.message}`;
    }

    if (value === undefined || typeof value === 'symbol' || typeof value === 'bigint') {
        return String(value);
    }

    if (typeof value === 'function') {
        return `[Function ${value.name || 'anonymous'}]`;
    }

    try {
        return JSON.stringify(value) ?? String(value);
    } catch {
        return String(value);
    }
}

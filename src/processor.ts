import { type Context, SpanKind } from '@opentelemetry/api';
import type { ReadableSpan, Span, SpanProcessor } from '@opentelemetry/sdk-trace-base';

type WaitUntil = (promise: Promise<unknown>) => void;

type Global = typeof globalThis & Record<symbol, unknown>;

const ROOTS = Symbol.for('@eklundlabs/monitoring-nextjs/roots');
const REQUESTS = Symbol.for('@eklundlabs/monitoring-nextjs/requests');

/** Requests whose span never ends shouldn't keep memory forever. */
const MAX_OPEN_ROOTS = 1000;

/** How many recent requests the log count is remembered for. */
const MAX_RECENT_REQUESTS = 1000;

/**
 * The open request span of each trace. Kept on globalThis because Next.js
 * bundles instrumentation.ts apart from the app's routes, so a route that
 * calls setUser() has its own copy of this module.
 */
export function openRoots(): Map<string, Span> {
    const g = globalThis as Global;
    g[ROOTS] ??= new Map<string, Span>();

    return g[ROOTS] as Map<string, Span>;
}

/**
 * Recent requests by trace id, with how many log lines each has recorded.
 * A request stays here after its span ends, so lines logged in after() are
 * still recorded; logging outside a request isn't.
 */
export function recentRequests(): Map<string, number> {
    const g = globalThis as Global;
    g[REQUESTS] ??= new Map<string, number>();

    return g[REQUESTS] as Map<string, number>;
}

function remember<T>(map: Map<string, T>, key: string, value: T, max: number): void {
    if (!map.has(key) && map.size >= max) {
        map.delete(map.keys().next().value as string);
    }

    map.set(key, value);
}

/**
 * The waitUntil of the request being handled, from the host. Next.js reads
 * "@next/request-context", which serverless hosts and adapters such as
 * OpenNext (Netlify, Cloudflare, AWS) provide; Vercel also provides its own.
 * A long-running server (next start) has none and needs none.
 */
export function hostWaitUntil(): WaitUntil | undefined {
    const g = globalThis as Global;

    for (const name of ['@next/request-context', '@vercel/request-context']) {
        const context = (g[Symbol.for(name)] as { get?: () => { waitUntil?: WaitUntil } | undefined } | undefined)?.get?.();

        if (typeof context?.waitUntil === 'function') {
            return context.waitUntil.bind(context);
        }
    }

    return undefined;
}

function isRequestSpan(span: Span): boolean {
    if (span.kind !== SpanKind.SERVER) {
        return false;
    }

    const parent = span.parentSpanContext;

    return parent === undefined || parent.isRemote === true;
}

/**
 * Hands spans to a batching processor, and sends the batch as soon as a
 * request is done when the host may freeze the function after responding:
 * the export is handed to the host's waitUntil so it finishes first.
 */
export class MonitoringSpanProcessor implements SpanProcessor {
    constructor(
        private readonly inner: SpanProcessor,
        private readonly waitUntil: () => WaitUntil | undefined = hostWaitUntil,
    ) {}

    onStart(span: Span, context: Context): void {
        this.inner.onStart(span, context);

        if (isRequestSpan(span)) {
            const { traceId } = span.spanContext();

            remember(openRoots(), traceId, span, MAX_OPEN_ROOTS);

            if (!recentRequests().has(traceId)) {
                remember(recentRequests(), traceId, 0, MAX_RECENT_REQUESTS);
            }
        }
    }

    onEnd(span: ReadableSpan): void {
        this.inner.onEnd(span);

        const { traceId, spanId } = span.spanContext();
        const roots = openRoots();

        if (roots.get(traceId)?.spanContext().spanId !== spanId) {
            return;
        }

        roots.delete(traceId);
        this.waitUntil()?.(this.inner.forceFlush().catch(() => undefined));
    }

    forceFlush(): Promise<void> {
        return this.inner.forceFlush();
    }

    shutdown(): Promise<void> {
        return this.inner.shutdown();
    }
}

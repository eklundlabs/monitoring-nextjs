import { type Context, SpanKind } from '@opentelemetry/api';
import type { ReadableSpan, Span, SpanProcessor } from '@opentelemetry/sdk-trace-base';

type WaitUntil = (promise: Promise<unknown>) => void;

type Global = typeof globalThis & Record<symbol, unknown>;

const ROOTS = Symbol.for('@eklundlabs/monitoring-nextjs/roots');

/** Requests whose span never ends shouldn't keep memory forever. */
const MAX_OPEN_ROOTS = 1000;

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
            const roots = openRoots();

            if (roots.size >= MAX_OPEN_ROOTS) {
                roots.delete(roots.keys().next().value as string);
            }

            roots.set(span.spanContext().traceId, span);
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

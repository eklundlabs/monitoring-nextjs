import { context, SpanKind, trace, TraceFlags } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { onRequestError } from '../src/core.js';
import { hostWaitUntil, MonitoringSpanProcessor, openRoots } from '../src/processor.js';
import { setUser } from '../src/user.js';

const exporter = new InMemorySpanExporter();
const inner = new SimpleSpanProcessor(exporter);
const waitUntil = vi.fn();
let hasHostContext = true;

beforeAll(() => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    trace.setGlobalTracerProvider(
        new BasicTracerProvider({ spanProcessors: [new MonitoringSpanProcessor(inner, () => (hasHostContext ? waitUntil : undefined))] }),
    );
});

afterEach(() => {
    exporter.reset();
    waitUntil.mockReset();
    openRoots().clear();
    hasHostContext = true;
});

const tracer = () => trace.getTracer('test');

describe('MonitoringSpanProcessor', () => {
    it('hands the export to the host once a request is done', () => {
        const flush = vi.spyOn(inner, 'forceFlush');
        const request = tracer().startSpan('GET /', { kind: SpanKind.SERVER });
        const child = tracer().startSpan('query', {}, trace.setSpan(context.active(), request));

        child.end();
        expect(waitUntil).not.toHaveBeenCalled();

        request.end();
        expect(flush).toHaveBeenCalledOnce();
        expect(waitUntil).toHaveBeenCalledOnce();
        expect(waitUntil.mock.calls[0][0]).toBeInstanceOf(Promise);
        expect(openRoots().size).toBe(0);
    });

    it('leaves batching alone on a server without waitUntil', () => {
        hasHostContext = false;
        const flush = vi.spyOn(inner, 'forceFlush');
        flush.mockClear();

        tracer().startSpan('GET /', { kind: SpanKind.SERVER }).end();

        expect(flush).not.toHaveBeenCalled();
        expect(exporter.getFinishedSpans()).toHaveLength(1);
    });

    it('treats a server span continuing a trace from elsewhere as a request', () => {
        const remote = trace.setSpanContext(context.active(), {
            traceId: 'a'.repeat(32),
            spanId: 'b'.repeat(16),
            traceFlags: TraceFlags.SAMPLED,
            isRemote: true,
        });

        tracer().startSpan('GET /', { kind: SpanKind.SERVER }, remote).end();

        expect(waitUntil).toHaveBeenCalledOnce();
    });

    it('does not count a nested server span as a request', () => {
        const request = tracer().startSpan('GET /', { kind: SpanKind.SERVER });
        tracer().startSpan('inner', { kind: SpanKind.SERVER }, trace.setSpan(context.active(), request)).end();

        expect(waitUntil).not.toHaveBeenCalled();
        request.end();
        expect(waitUntil).toHaveBeenCalledOnce();
    });
});

describe('request helpers', () => {
    it('records an error on the active span and how the route was rendered on the request', async () => {
        const request = tracer().startSpan('POST /checkout', { kind: SpanKind.SERVER });

        await context.with(trace.setSpan(context.active(), request), async () => {
            const render = tracer().startSpan('render');
            await context.with(trace.setSpan(context.active(), render), () =>
                onRequestError(new TypeError('boom'), { path: '/checkout', method: 'POST', headers: {} }, {
                    routerKind: 'App Router',
                    routePath: '/checkout',
                    routeType: 'action',
                }),
            );
            render.end();
        });
        request.end();

        const [render, root] = exporter.getFinishedSpans();

        expect(render.events[0].name).toBe('exception');
        expect(render.events[0].attributes?.['exception.type']).toBe('TypeError');
        expect(render.status.code).toBe(2);
        expect(root.attributes['eklundlabs.route_type']).toBe('action');
        expect(root.attributes['eklundlabs.router_kind']).toBe('App Router');
    });

    it('records a thrown value that is no Error without a made-up stack', async () => {
        const request = tracer().startSpan('GET /api', { kind: SpanKind.SERVER });

        await context.with(trace.setSpan(context.active(), request), () =>
            onRequestError('a plain string', { path: '/api', method: 'GET', headers: {} }, { routerKind: 'App Router', routePath: '/api', routeType: 'route' }),
        );
        request.end();

        expect(exporter.getFinishedSpans()[0].events[0].attributes).toEqual({ 'exception.type': 'Error', 'exception.message': 'a plain string' });
    });

    it('puts the user on the request span, wherever it is called from', () => {
        const request = tracer().startSpan('GET /account', { kind: SpanKind.SERVER });

        context.with(trace.setSpan(context.active(), request), () => {
            const child = tracer().startSpan('render');
            context.with(trace.setSpan(context.active(), child), () => setUser(42));
            child.end();
        });
        request.end();

        expect(exporter.getFinishedSpans()[1].attributes['enduser.id']).toBe('42');
    });

    it('does nothing outside a request', () => {
        expect(() => setUser('1')).not.toThrow();
        expect(hostWaitUntil()).toBeUndefined();
    });
});

describe('hostWaitUntil', () => {
    it('uses the request context Next.js and serverless hosts provide', () => {
        const fn = vi.fn();
        const g = globalThis as Record<symbol, unknown>;
        g[Symbol.for('@next/request-context')] = { get: () => ({ waitUntil: fn }) };

        const promise = Promise.resolve();
        hostWaitUntil()?.(promise);

        expect(fn).toHaveBeenCalledWith(promise);
        delete g[Symbol.for('@next/request-context')];
    });
});

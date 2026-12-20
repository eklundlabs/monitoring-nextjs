import { context, SpanKind, trace } from '@opentelemetry/api';
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks';
import { BasicTracerProvider, InMemorySpanExporter, SimpleSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { captureConsole, format, logCapture, MAX_LINE_LENGTH, MAX_LINES_PER_REQUEST, record } from '../src/logs.js';
import { MonitoringSpanProcessor, openRoots, recentRequests } from '../src/processor.js';

const exporter = new InMemorySpanExporter();

beforeAll(() => {
    context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
    trace.setGlobalTracerProvider(
        new BasicTracerProvider({ spanProcessors: [new MonitoringSpanProcessor(new SimpleSpanProcessor(exporter), () => undefined)] }),
    );
});

afterEach(() => {
    exporter.reset();
    openRoots().clear();
    recentRequests().clear();
});

const tracer = () => trace.getTracer('test');

/** Runs fn inside a request span and returns the log events of the trace. */
function inRequest(fn: () => void) {
    const request = tracer().startSpan('GET /', { kind: SpanKind.SERVER });
    context.with(trace.setSpan(context.active(), request), fn);
    request.end();

    return exporter
        .getFinishedSpans()
        .flatMap((span) => span.events)
        .filter((event) => event.name === 'log')
        .map((event) => event.attributes);
}

describe('record', () => {
    it('keeps a line on the request it was logged in', () => {
        const lines = inRequest(() => record('warning', ['payment slow', { ms: 812 }]));

        expect(lines).toEqual([{ 'log.level': 'warning', 'log.message': 'payment slow {"ms":812}' }]);
    });

    it('records nothing outside a request', () => {
        record('error', ['at startup']);
        tracer().startSpan('startup').end();

        expect(exporter.getFinishedSpans().flatMap((span) => span.events)).toHaveLength(0);
    });

    it('keeps lines logged after the request span has ended, as in after()', () => {
        const request = tracer().startSpan('GET /', { kind: SpanKind.SERVER });
        const ctx = trace.setSpan(context.active(), request);
        request.end();

        context.with(ctx, () => record('error', ['in after()']));

        const log = exporter.getFinishedSpans().find((span) => span.name === 'log');
        expect(log?.spanContext().traceId).toBe(request.spanContext().traceId);
        expect(log?.events[0].attributes).toEqual({ 'log.level': 'error', 'log.message': 'in after()' });
    });

    it('keeps a limited number of lines per request and says the rest were left out', () => {
        const lines = inRequest(() => {
            for (let i = 0; i < MAX_LINES_PER_REQUEST + 20; i++) {
                record('warning', [`line ${i}`]);
            }
        });

        expect(lines).toHaveLength(MAX_LINES_PER_REQUEST + 1);
        expect(lines.at(-2)?.['log.message']).toBe(`line ${MAX_LINES_PER_REQUEST - 1}`);
        expect(lines.at(-1)).toEqual({ 'log.level': 'notice', 'log.message': expect.stringContaining('left out') });
    });

    it('cuts long lines', () => {
        const [line] = inRequest(() => record('error', ['x'.repeat(MAX_LINE_LENGTH * 2)]));

        expect(String(line?.['log.message'])).toHaveLength(MAX_LINE_LENGTH);
    });
});

/** Runs fn inside a request span and returns every event of the trace. */
function eventsInRequest(fn: () => void): Array<Record<string, unknown>> {
    const request = tracer().startSpan('GET /', { kind: SpanKind.SERVER });
    context.with(trace.setSpan(context.active(), request), fn);
    request.end();

    return exporter.getFinishedSpans().flatMap((span) => span.events.map((event) => ({ name: event.name, ...event.attributes })));
}

describe('errors on the console', () => {
    it('keeps a caught error that is logged as an exception, not as text', () => {
        const error = new TypeError('Sync failed for user 4821');

        expect(eventsInRequest(() => record('error', ['Bulk push failed', error]))).toEqual([
            { name: 'exception', 'exception.type': 'TypeError', 'exception.message': 'Sync failed for user 4821', 'exception.stacktrace': error.stack },
        ]);
    });

    it('knows an error from another realm, as the edge runtime throws them', () => {
        const foreign = { name: 'RangeError', message: 'Edge handler failed', stack: 'RangeError: Edge handler failed\n    at handler (edge.js:1:1)' };

        expect(eventsInRequest(() => record('error', ['⨯', foreign]))).toEqual([
            { name: 'exception', 'exception.type': 'RangeError', 'exception.message': 'Edge handler failed', 'exception.stacktrace': foreign.stack },
        ]);
    });

    it('names an error by its name, not its code', () => {
        const [event] = eventsInRequest(() => record('error', [new DOMException('The operation was aborted due to timeout', 'TimeoutError')]));

        expect(event['exception.type']).toBe('TimeoutError');
    });

    it('keeps what Next.js prints for a thrown value that is no Error as an exception', () => {
        const expected = [{ name: 'exception', 'exception.type': 'Error', 'exception.message': 'a plain string was thrown' }];

        expect(eventsInRequest(() => record('error', [' \u001b[31m⨯\u001b[39m', 'a plain string was thrown']))).toEqual(expected);
        exporter.reset();
        expect(eventsInRequest(() => record('error', ['⨯ a plain string was thrown']))).toEqual(expected);
    });

    it('leaves a warning with an error, and an error without one, as log lines', () => {
        const events = eventsInRequest(() => {
            record('warning', ['retrying', new Error('timeout')]);
            record('error', ['Bulk push failed: timeout']);
        });

        expect(events.map((event) => [event.name, event['log.level']])).toEqual([
            ['log', 'warning'],
            ['log', 'error'],
        ]);
    });
});

describe('format', () => {
    it('reads console arguments as Node prints them', () => {
        expect(format(['user %s has %d items', 'ada', '3', { extra: true }])).toBe('user ada has 3 items {"extra":true}');
        expect(format(['100%% done'])).toBe('100% done');
        expect(format([{ a: 1 }, 2, undefined, null])).toBe('{"a":1} 2 undefined null');
        expect(format([10n, Symbol('s'), function named() {}])).toBe('10 Symbol(s) [Function named]');
    });

    it('shows an error with its stack', () => {
        const error = new Error('boom');

        expect(format(['failed:', error])).toBe(`failed: ${error.stack}`);
    });

    it('survives values JSON cannot write', () => {
        const circular: Record<string, unknown> = {};
        circular.self = circular;

        expect(format([circular])).toBe('[object Object]');
    });
});

describe('logCapture', () => {
    it('defaults to warnings and errors', () => {
        expect(logCapture(undefined, {})).toBe('warn');
        expect(logCapture(undefined, { EKLUNDLABS_MONITORING_LOGS: 'all' })).toBe('all');
        expect(logCapture(undefined, { EKLUNDLABS_MONITORING_LOGS: 'false' })).toBe(false);
        expect(logCapture(false, { EKLUNDLABS_MONITORING_LOGS: 'all' })).toBe(false);
    });
});

describe('captureConsole', () => {
    it('records warnings and errors, prints as before, and leaves console.log alone', () => {
        const printed: unknown[][] = [];
        const original = { log: console.log, warn: console.warn, error: console.error };
        console.log = (...args: unknown[]) => printed.push(['log', ...args]);
        console.warn = (...args: unknown[]) => printed.push(['warn', ...args]);
        console.error = (...args: unknown[]) => printed.push(['error', ...args]);

        try {
            captureConsole('warn');

            const lines = inRequest(() => {
                console.log('debugging');
                console.warn('slow');
                console.error('broken');
            });

            expect(lines.map((line) => line?.['log.level'])).toEqual(['warning', 'error']);
            expect(printed).toEqual([
                ['log', 'debugging'],
                ['warn', 'slow'],
                ['error', 'broken'],
            ]);
        } finally {
            Object.assign(console, original);
            delete (globalThis as Record<symbol, unknown>)[Symbol.for('@eklundlabs/monitoring-nextjs/console')];
        }
    });

    it('records nothing when turned off', () => {
        const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

        captureConsole(false);
        const lines = inRequest(() => console.warn('slow'));

        expect(lines).toHaveLength(0);
        warn.mockRestore();
    });
});

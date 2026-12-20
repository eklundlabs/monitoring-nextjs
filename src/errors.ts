import type { Attributes } from '@opentelemetry/api';

type ErrorLike = { name?: unknown; message: string; stack?: unknown };

type SourceReader = (stack: string) => { file: string; line: number; start: number; lines: string[]; frame?: number }[];

let readSource: SourceReader | undefined;

/**
 * Sets what reads the code around the lines of a stack trace. Only
 * the Node.js runtime has one: the edge runtime can't read files.
 */
export function setSourceReader(reader: SourceReader | undefined): void {
    readSource = reader;
}

/**
 * An Error, also one from another realm: the edge runtime's errors aren't
 * instances of this module's Error.
 */
export function isErrorLike(value: unknown): value is ErrorLike {
    if (value instanceof Error) {
        return true;
    }

    if (typeof value !== 'object' || value === null) {
        return false;
    }

    const { message, stack, name } = value as Record<string, unknown>;

    return typeof message === 'string' && (typeof stack === 'string' || typeof name === 'string');
}

/**
 * What was thrown, as the attributes of an OpenTelemetry exception event,
 * with the code around the line it came from when that can be read.
 * The type is the error's name: OpenTelemetry's own recordException prefers
 * its code, which names a fetch timeout "23".
 */
export function exceptionAttributes(error: unknown): Attributes {
    if (!isErrorLike(error)) {
        return { 'exception.type': 'Error', 'exception.message': String(error) };
    }

    const sources = typeof error.stack === 'string' ? (readSource?.(error.stack) ?? []) : [];

    return {
        'exception.type': typeof error.name === 'string' && error.name !== '' ? error.name : 'Error',
        'exception.message': error.message,
        ...(typeof error.stack === 'string' ? { 'exception.stacktrace': error.stack } : {}),
        // the lines that failed, for the issue's page
        ...(sources.length > 0 ? { 'eklundlabs.sources': JSON.stringify(sources) } : {}),
    };
}

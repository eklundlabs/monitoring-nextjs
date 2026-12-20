import { SpanStatusCode, trace } from '@opentelemetry/api';
import { BatchSpanProcessor } from '@opentelemetry/sdk-trace-base';
import { OTLPHttpJsonTraceExporter, registerOTel } from '@vercel/otel';
import { detectSource } from './detect.js';
import { exceptionAttributes } from './errors.js';
import { captureConsole, type LogCapture, logCapture } from './logs.js';
import { MonitoringSpanProcessor, openRoots } from './processor.js';
import { VERSION } from './version.js';

export const DEFAULT_URL = 'https://monitoring.eklundlabs.dev';

type Configuration = Exclude<Parameters<typeof registerOTel>[0], string | undefined>;
type Instrumentations = NonNullable<Configuration['instrumentations']>;

export type MonitoringOptions = {
    /** The site key. Defaults to EKLUNDLABS_MONITORING_KEY. */
    key?: string;
    /** Where Monitoring runs. Defaults to EKLUNDLABS_MONITORING_URL, then monitoring.eklundlabs.dev. */
    url?: string;
    /** The app's name in the dashboard. Defaults to EKLUNDLABS_MONITORING_APP. */
    app?: string;
    /** Defaults to EKLUNDLABS_MONITORING_ENV, then what the host says, then NODE_ENV. */
    env?: string;
    /**
     * The version of your code, such as a commit or "2.3.12". Monitoring creates
     * the release the first time it sees it. Defaults to
     * EKLUNDLABS_MONITORING_RELEASE; without either there are no releases.
     */
    release?: string;
    /** More OpenTelemetry instrumentations, such as Prisma's. */
    instrumentations?: Instrumentations;
    /**
     * Which console calls made during a request are kept with it: 'warn'
     * (console.warn and console.error, the default), 'all' or false.
     * Defaults to EKLUNDLABS_MONITORING_LOGS.
     */
    logs?: LogCapture;
    /** Set to false to turn monitoring off. Defaults to EKLUNDLABS_MONITORING_ENABLED. */
    enabled?: boolean;
};

const REGISTERED = Symbol.for('@eklundlabs/monitoring-nextjs/registered');

/**
 * Starts OpenTelemetry for this runtime and sends its traces to Monitoring.
 * Each runtime entry (Node.js, edge) passes the instrumentations that work
 * in it.
 */
export async function start(options: MonitoringOptions, runtimeInstrumentations: () => Promise<Instrumentations>): Promise<void> {
    const g = globalThis as typeof globalThis & Record<symbol, unknown>;
    const env = process.env;
    const key = options.key ?? env.EKLUNDLABS_MONITORING_KEY;
    const enabled = options.enabled ?? env.EKLUNDLABS_MONITORING_ENABLED !== 'false';

    if (g[REGISTERED] || !enabled) {
        return;
    }

    if (!key) {
        if (env.NODE_ENV === 'production') {
            console.warn('[eklundlabs-monitoring] EKLUNDLABS_MONITORING_KEY is not set, so nothing is sent. Copy the key from the site’s page in the dashboard.');
        }

        return;
    }

    g[REGISTERED] = true;

    const url = (options.url ?? env.EKLUNDLABS_MONITORING_URL ?? DEFAULT_URL).replace(/\/+$/, '');
    const detected = detectSource(env);
    const source = {
        ...detected,
        app: options.app ?? detected.app,
        env: options.env ?? detected.env,
        release: options.release ?? detected.release,
    };

    const exporter = new OTLPHttpJsonTraceExporter({
        url: `${url}/ingest/otlp/v1/traces`,
        headers: { Authorization: `Bearer ${key}` },
    });

    const attributes: Record<string, string> = {
        'deployment.environment.name': source.env,
        'eklundlabs.package': `monitoring-nextjs@${VERSION}`,
    };
    // Monitoring reads only this attribute: @vercel/otel fills service.version
    // with Vercel's deploy id by itself, which is no release you chose
    if (source.release) attributes['eklundlabs.release'] = source.release;
    if (source.region) attributes['cloud.region'] = source.region;
    if (source.host) attributes['host.name'] = source.host;

    registerOTel({
        serviceName: source.app,
        attributes,
        spanProcessors: [new MonitoringSpanProcessor(new BatchSpanProcessor(exporter, { scheduledDelayMillis: 2000 }))],
        instrumentations: ['fetch', ...(await runtimeInstrumentations()), ...(options.instrumentations ?? [])],
        instrumentationConfig: {
            // the exports themselves are fetches: don't trace them
            fetch: { ignoreUrls: [`${url}/ingest`] },
        },
    });

    captureConsole(logCapture(options.logs, env));
}

type RequestErrorContext = {
    routerKind: string;
    routePath: string;
    routeType: string;
    renderSource?: string;
    revalidateReason?: string;
};

/**
 * Next.js calls this for every error on the server: in pages, layouts, route
 * handlers, server actions and middleware. Errors in server actions reach
 * OpenTelemetry only this way.
 */
export async function onRequestError(
    error: unknown,
    _request: { path: string; method: string; headers: Record<string, string | string[] | undefined> },
    context: RequestErrorContext,
): Promise<void> {
    const span = trace.getActiveSpan();

    if (!span) {
        return;
    }

    const attributes = exceptionAttributes(error);
    span.addEvent('exception', attributes);
    span.setStatus({ code: SpanStatusCode.ERROR, message: String(attributes['exception.message']) });

    const root = openRoots().get(span.spanContext().traceId) ?? span;
    root.setAttribute('eklundlabs.route_type', context.routeType);
    root.setAttribute('eklundlabs.router_kind', context.routerKind);
}

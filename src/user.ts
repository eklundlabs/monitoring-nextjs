import { trace } from '@opentelemetry/api';
import { openRoots } from './processor.js';

/**
 * Who the current request is for, shown with the request and its errors in
 * the dashboard. Pass an id rather than a name or email.
 *
 * ```ts
 * const session = await auth();
 * setUser(session?.user.id);
 * ```
 */
export function setUser(id: string | number | null | undefined): void {
    const active = trace.getActiveSpan();

    if (!active || id === null || id === undefined || id === '') {
        return;
    }

    const root = openRoots().get(active.spanContext().traceId) ?? active;
    root.setAttribute('enduser.id', String(id));
}

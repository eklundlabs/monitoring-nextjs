import { type MonitoringOptions, start } from './core.js';

export { onRequestError, type MonitoringOptions } from './core.js';
export type { LogCapture } from './logs.js';
export { setUser } from './user.js';

// The edge runtime has no database drivers to instrument: requests, fetches
// and errors are recorded.

export function registerMonitoring(options: MonitoringOptions = {}): Promise<void> {
    return start(options, async () => []);
}

export function register(): Promise<void> {
    return registerMonitoring();
}

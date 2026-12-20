# Eklund Labs Monitoring for Next.js

Sends a Next.js app's requests, database queries, outgoing requests and errors to
[Eklund Labs Monitoring](https://monitoring.eklundlabs.dev). It only uses Next.js's own
hooks, so it isn't tied to a host: on Vercel, on Netlify, Cloudflare or AWS through
OpenNext, or with `next start` on your own server.

Requires Next.js 15 or later.

## Set up

The quickest way is the setup screen of your site in Monitoring, which gives a coding
agent a one-time code. To do it by hand:

1. Install the package:

   ```sh
   npm install @eklundlabs/monitoring-nextjs
   ```

2. Add `instrumentation.ts` next to your `app` folder (in `src/` if you use one):

   ```ts
   export { register, onRequestError } from '@eklundlabs/monitoring-nextjs';
   ```

3. Add the site key from Monitoring to `.env.local`, and to your host's environment
   variables:

   ```sh
   EKLUNDLABS_MONITORING_KEY=elm_...
   ```

4. Check the connection:

   ```sh
   npx eklundlabs-monitoring test
   ```

With a setup code from Monitoring, `npx eklundlabs-monitoring install elms_...` does
steps 2 to 4.

## What is recorded

- Every request with its route, status and duration, also behind middleware.
- Errors in pages, layouts, route handlers, server actions and middleware, through
  Next.js's `onRequestError`.
- The code around the lines of your own code in an error's stack trace, five lines each
  way for up to eight of them, so the issue shows what failed. It is read from the source maps Next.js writes next to the server's
  files: a Turbopack build has them, and a webpack build does with
  `experimental.serverSourceMaps` on. Not on the edge runtime, which can't read files.
  A production build inlines small functions, and a call that was inlined has no place of
  its own in the source map: such frames go without code, and the line that threw keeps it.
- Queries made with `pg` or `mysql2`, and so with Drizzle, Kysely or Knex on top of them.
- Outgoing `fetch` calls, without their query strings.
- Work in `after()`, as part of the request it belongs to.
- Errors you catch and log with `console.error('Sync failed', error)`, promises that
  reject with nobody waiting for them, and errors in `after()`: each is kept as an error
  with its type and stack, like one that was thrown.
- `console.warn` and `console.error` during a request, as that request's logs. A request
  keeps 100 lines of at most 1,000 characters each. With `logs: 'all'`, `console.log`,
  `console.info` and `console.debug` are kept too. The console prints as before.

Not recorded: errors in the browser, and anything logged or thrown outside a request,
such as at startup or in a timer.

On serverless hosts the data is sent when each request is done, through the host's
`waitUntil`, so it isn't lost when the function is frozen.

### Who a request was for

```ts
import { setUser } from '@eklundlabs/monitoring-nextjs';

const session = await auth();
setUser(session?.user.id);
```

Pass an id, not a name or email.

## Configuration

| Variable | Default |
| --- | --- |
| `EKLUNDLABS_MONITORING_KEY` | Required. The site key. |
| `EKLUNDLABS_MONITORING_URL` | `https://monitoring.eklundlabs.dev` |
| `EKLUNDLABS_MONITORING_APP` | The `name` in package.json when started with npm, otherwise `nextjs` |
| `EKLUNDLABS_MONITORING_ENV` | What the host says (Vercel, Netlify, Railway, Render), then `NODE_ENV` |
| `EKLUNDLABS_MONITORING_RELEASE` | None. The version of your code, such as a commit. Monitoring creates the release the first time it sees it |
| `EKLUNDLABS_MONITORING_LOGS` | `warn`. `all` keeps every console call, `false` none. |
| `EKLUNDLABS_MONITORING_ENABLED` | `true`. Set to `false` to send nothing. |

The same can be passed in code:

```ts
import { registerMonitoring } from '@eklundlabs/monitoring-nextjs';
export { onRequestError } from '@eklundlabs/monitoring-nextjs';

export async function register() {
    await registerMonitoring({ app: 'storefront' });
}
```

### Prisma

Prisma has its own OpenTelemetry instrumentation. Install `@prisma/instrumentation` and
pass it in:

```ts
import { PrismaInstrumentation } from '@prisma/instrumentation';

export async function register() {
    await registerMonitoring({ instrumentations: [new PrismaInstrumentation()] });
}
```

## How it works

The package sets up OpenTelemetry with [`@vercel/otel`](https://github.com/vercel/otel),
which supports both the Node.js and the edge runtime, and exports traces as OTLP/JSON to
Monitoring's `/ingest/otlp/v1/traces`. Any OpenTelemetry exporter can send there with the
site key as a bearer token.

## Developing

```sh
npm install
npm test
npm run build
```

`examples/basic` is a Next.js app that uses the package from this folder (run
`npm run build` here first). `tools/capture-otlp.mjs` records what an app exports, for
writing tests against real payloads.

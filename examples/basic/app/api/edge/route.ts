export const runtime = 'edge';

export async function GET(request: Request) {
    const res = await fetch('http://127.0.0.1:4318/echo?from=edge', { cache: 'no-store' });

    if (new URL(request.url).searchParams.has('fail')) {
        throw new RangeError('Edge handler failed for item 77');
    }

    return Response.json({ edge: true, echo: await res.json() });
}

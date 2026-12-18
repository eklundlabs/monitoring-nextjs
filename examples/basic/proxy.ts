import { NextResponse, type NextRequest } from 'next/server';

export function proxy(request: NextRequest) {
    if (request.nextUrl.pathname === '/proxy-fail') {
        throw new Error('Proxy rejected the request');
    }

    return NextResponse.next();
}

export const config = { matcher: ['/proxy-fail', '/account'] };

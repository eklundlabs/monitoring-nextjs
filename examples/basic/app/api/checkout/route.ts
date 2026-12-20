import { totalOf } from '@/lib/pricing';

export const dynamic = 'force-dynamic';

// An error a few calls deep, to see the code of each frame in the issue.
export async function GET() {
    const cart = [
        { sku: 'tee', quantity: 2, price: 199 },
        { sku: 'mug', quantity: 1 },
    ];

    return Response.json({ total: totalOf(cart) });
}

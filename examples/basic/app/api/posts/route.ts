import { db } from '@/lib/db';

export async function GET() {
    const { rows } = await db.query('select id, title from posts where user_id = $1 limit 5', [1]);
    await fetch('http://127.0.0.1:4318/echo?from=api', { cache: 'no-store' });
    return Response.json(rows);
}

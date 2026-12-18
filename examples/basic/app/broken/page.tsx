import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Broken() {
    await db.query('select 1');
    throw new Error('The broken page broke');
}

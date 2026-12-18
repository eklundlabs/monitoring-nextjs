import { setUser } from '@eklundlabs/monitoring-nextjs';
import { after } from 'next/server';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Account() {
    setUser(17);
    const { rows } = await db.query('select name from users where id = $1', [1]);
    // work after the response, to see it reach the same trace
    after(async () => {
        await db.query('select count(*) from posts');
    });

    return <p>Hello {rows[0].name}</p>;
}

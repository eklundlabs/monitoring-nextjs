import { setUser } from '@eklundlabs/monitoring-nextjs';
import { after } from 'next/server';
import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Account() {
    setUser(17);
    // console.warn and console.error are kept with the request, console.log only with logs: 'all'
    console.log('rendering the account page');
    console.warn('account lookup slow: %dms', 812);
    const { rows } = await db.query('select name from users where id = $1', [1]);
    // work after the response, to see it reach the same trace
    after(async () => {
        await db.query('select count(*) from posts');
        console.error('sending the welcome mail failed', new Error('SMTP timeout'));
    });

    return <p>Hello {rows[0].name}</p>;
}

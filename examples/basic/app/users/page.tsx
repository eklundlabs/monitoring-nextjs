import { db } from '@/lib/db';

export const dynamic = 'force-dynamic';

export default async function Users() {
    const { rows: users } = await db.query('select id, name from users order by id');
    // deliberately one query per user, to see an N+1 in the trace
    const withPosts = await Promise.all(
        users.map(async (user) => {
            const { rows } = await db.query('select count(*)::int as n from posts where user_id = $1', [user.id]);
            return { ...user, posts: rows[0].n };
        }),
    );

    return (
        <ul>
            {withPosts.map((u) => <li key={u.id}>{u.name}: {u.posts}</li>)}
        </ul>
    );
}

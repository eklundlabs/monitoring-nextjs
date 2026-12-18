import Link from 'next/link';

export const dynamic = 'force-dynamic';

export default async function Home() {
    const res = await fetch('http://127.0.0.1:4318/echo?from=home', { cache: 'no-store' });
    const data = await res.json();

    return (
        <main>
            <h1>Example</h1>
            <p>echo: {JSON.stringify(data)}</p>
            <ul>
                <li><Link href="/users">users (N+1)</Link></li>
                <li><Link href="/broken">broken page</Link></li>
                <li><a href="/api/posts">api/posts</a></li>
                <li><a href="/api/boom">api/boom</a></li>
                <li><Link href="/actions">server action</Link></li>
            </ul>
        </main>
    );
}

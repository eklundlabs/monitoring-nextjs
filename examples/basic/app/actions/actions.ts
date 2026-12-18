'use server';

import { db } from '@/lib/db';

export async function failingAction() {
    await db.query('insert into posts(user_id, title) values ($1, $2)', [1, 'from action']);
    throw new TypeError('Cannot read properties of undefined (reading "id")');
}

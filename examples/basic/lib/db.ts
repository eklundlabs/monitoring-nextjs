import { Pool } from 'pg';

export const db = new Pool({
    connectionString: process.env.DATABASE_URL ?? 'postgres://postgres@127.0.0.1:5432/monitoring_next_example',
});

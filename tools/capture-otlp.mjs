// Records every OTLP/HTTP JSON export to a file, so the payloads a real
// Next.js app sends can be used as test fixtures. Also answers /echo, a
// stand-in for an outside API the example app fetches.
import { createServer } from 'node:http';
import { mkdirSync, writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'captures';
const port = Number(process.env.PORT ?? 4318);
let n = 0;

mkdirSync(dir, { recursive: true });

createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
        if (req.url?.startsWith('/echo')) {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ ok: true }));
            return;
        }

        let body = Buffer.concat(chunks);
        if (req.headers['content-encoding'] === 'gzip') body = gunzipSync(body);

        const file = join(dir, `${String(++n).padStart(3, '0')}${req.url.replaceAll('/', '_')}.json`);
        try {
            writeFileSync(file, JSON.stringify(JSON.parse(body.toString()), null, 2));
        } catch {
            writeFileSync(file + '.raw', body);
        }
        console.log(req.method, req.url, req.headers['content-type'], body.length, '->', file);
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end('{}');
    });
}).listen(port, () => console.log(`capturing on :${port} into ${dir}`));

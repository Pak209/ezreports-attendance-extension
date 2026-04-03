/**
 * Optional local helper (Node 18+). Run: node sample-server.mjs
 * Enable in extension Options → "POST reconciliation to local server".
 * Expects POST /reconcile with JSON from the extension background.
 */
import http from 'node:http';

const port = Number(process.env.PORT || 17300);

const server = http.createServer(async (req, res) => {
  if (req.url === '/health' && req.method === 'GET') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  if (req.url === '/reconcile' && req.method === 'POST') {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const body = Buffer.concat(chunks).toString('utf8');
    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      res.writeHead(400);
      res.end('invalid json');
      return;
    }
    console.log('[reconcile]', new Date().toISOString(), JSON.stringify(payload, null, 2));
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }
  res.writeHead(404);
  res.end();
});

server.listen(port, '127.0.0.1', () => {
  console.log(`EZReports helper listening on http://127.0.0.1:${port}`);
});

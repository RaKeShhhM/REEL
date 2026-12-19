import http from 'node:http';

const port = Number(process.env.PORT || 8001);
const server = http.createServer(async (req, res) => {
  if (req.method === 'GET' && req.url === '/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok' }));
    return;
  }
  if (req.method === 'GET' && req.url === '/capabilities') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ contentType: 'meeting', languages: { english: {}, hinglish: {} } }));
    return;
  }
  if (req.method === 'POST' && req.url === '/process') {
    const auth = req.headers['x-internal-secret'];
    if (!auth) {
      res.writeHead(401, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ detail: 'Invalid internal secret' }));
      return;
    }
    // Drain request body to avoid socket issues.
    for await (const _ of req) {}
    res.writeHead(202, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ accepted: true, queued: true }));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ detail: 'not found' }));
});
server.listen(port, '127.0.0.1', () => console.log(`mock-ai listening on ${port}`));

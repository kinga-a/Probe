import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { serve } from '@hono/node-server';
import { serveStatic } from '@hono/node-server/serve-static';
import { app } from './app.js';
import { config } from './config.js';
import { runCronTick } from './cron.js';

if (existsSync(config.webDistPath)) {
  app.use(
    '*',
    serveStatic({
      root: config.webDistPath,
      rewriteRequestPath: (path) => path,
    })
  );

  app.get('*', (c) => {
    if (c.req.path.startsWith('/api/')) return c.json({ error: 'Not Found' }, 404);
    const indexFile = join(config.webDistPath, 'index.html');
    if (existsSync(indexFile)) {
      return c.html(readFileSync(indexFile, 'utf8'));
    }
    return c.text('EdgeProbe API is running. Web build is missing.', 200);
  });
} else {
  app.get('/', (c) =>
    c.text('EdgeProbe API is running. Build the web workspace to serve the dashboard.')
  );
}

const cronTimer = setInterval(() => {
  runCronTick().catch((error) => console.error('[cron]', error));
}, 60_000);
cronTimer.unref?.();

setTimeout(() => {
  runCronTick().catch((error) => console.error('[cron initial]', error));
}, 3000).unref?.();

serve(
  {
    fetch: app.fetch,
    port: config.port,
    hostname: '0.0.0.0',
  },
  (info) => {
    console.log(`EdgeProbe server listening on http://0.0.0.0:${info.port}`);
    console.log(`SQLite database: ${config.dbPath}`);
  }
);

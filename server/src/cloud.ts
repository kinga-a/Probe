import { app } from './app.js';
import { configureRuntimeEnv, ensureDbReady } from './db.js';

type EdgeEnv = Record<string, unknown> | undefined;

export async function handleEdgeRequest(request: Request, env?: EdgeEnv) {
  configureRuntimeEnv(env);

  // EdgeOne 线上域名默认 HTTPS；本地/自建 Node 仍由 COOKIE_SECURE 控制。
  if (!process.env.COOKIE_SECURE) {
    process.env.COOKIE_SECURE = 'true';
  }

  try {
    await ensureDbReady();
  } catch (error) {
    console.error('[edgeone] database initialization failed', error);
    return Response.json(
      {
        error: '数据库尚未就绪，请确认 PostgreSQL 已绑定、迁移已执行且环境变量已生效。',
      },
      { status: 503 }
    );
  }

  return app.fetch(request, env as Record<string, unknown>);
}

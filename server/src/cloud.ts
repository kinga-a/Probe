import { app } from './app.js';
import { configureRuntimeEnv, ensureDbReady } from './db.js';

type EdgeEnv = Record<string, unknown> | undefined;

export async function handleEdgeRequest(
  request: Request,
  env?: EdgeEnv,
  mountPrefix?: string
) {
  configureRuntimeEnv(env);

  // EdgeOne 的 /api/[[default]] 框架函数可能在调用应用前剥离 /api 前缀；
  // Hono 路由仍保留完整路径，因此这里按函数挂载目录补回前缀。
  let edgeRequest = request;
  if (mountPrefix) {
    const prefix = mountPrefix.startsWith('/') ? mountPrefix : `/${mountPrefix}`;
    const url = new URL(request.url);
    const pathname = url.pathname;
    const alreadyMounted = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (!alreadyMounted) {
      const suffix = pathname === '/' ? '' : pathname.startsWith('/') ? pathname : `/${pathname}`;
      url.pathname = `${prefix}${suffix}`;
      edgeRequest = new Request(url, request);
    }
  }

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

  return app.fetch(edgeRequest, env as Record<string, unknown>);
}

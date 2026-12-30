import { handleEdgeRequest } from '../../server/dist/cloud.js';

const handler = {
  fetch(request, env) {
    return handleEdgeRequest(request, env, '/mcp');
  },
};

export async function onRequest(context) {
  return handleEdgeRequest(context.request, context.env, '/mcp');
}

export default handler;

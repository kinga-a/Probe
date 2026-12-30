import { handleEdgeRequest } from '../../server/dist/cloud.js';

const handler = {
  fetch(request, env) {
    return handleEdgeRequest(request, env, '/api');
  },
};

export async function onRequest(context) {
  return handleEdgeRequest(context.request, context.env, '/api');
}

export default handler;

import { handleEdgeRequest } from '../../server/dist/cloud.js';

export async function onRequest(context) {
  return handleEdgeRequest(context.request, context.env);
}

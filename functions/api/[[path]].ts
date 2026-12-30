import worker from '../../workers/index.ts';

interface PagesFunctionContext {
  request: Request;
  env: Record<string, unknown>;
  waitUntil: (promise: Promise<unknown>) => void;
}

/**
 * Cloudflare Pages Functions catch-all handler for `/api/*`.
 * Reuses the exact same D1 + DNS + OAuth Worker logic defined in `workers/index.ts`.
 */
export async function onRequest(context: PagesFunctionContext): Promise<Response> {
  return worker.fetch(
    context.request,
    context.env as Parameters<typeof worker.fetch>[1],
    { waitUntil: context.waitUntil }
  );
}

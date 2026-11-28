import type { IncomingMessage, ServerResponse } from 'node:http';
import { createServerApp } from '../server.ts';

process.env.VERCEL = process.env.VERCEL || '1';
process.env.TERRANOVA_SERVERLESS = '1';

const appPromise = createServerApp({ serverless: true });

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await appPromise;
  app(req, res);
}

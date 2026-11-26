import type { FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { requireUser, type ServerCtx } from './helpers';
import { getSettings, saveSettings } from '../services/settings';
import { insertEvent } from '../services/events';

const fallback = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="14" fill="#2563eb"/><text x="32" y="46" text-anchor="middle" font-size="46" fill="white">Q</text></svg>');
export function registerFaviconRoutes(app: FastifyInstance, ctx: ServerCtx): void {
  const serve = async (_req: unknown, reply: import('fastify').FastifyReply) => {
    const row = ctx.db.prepare("SELECT value_json FROM settings WHERE key='favicon_asset'").get() as { value_json: string } | undefined;
    const asset = row ? JSON.parse(row.value_json) as { mime: string; base64: string } : null;
    return reply.header('Cache-Control', 'no-cache').header('X-Content-Type-Options', 'nosniff').header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox").type(asset?.mime ?? 'image/svg+xml').send(asset ? Buffer.from(asset.base64, 'base64') : fallback);
  };
  app.get('/api/public/favicon', serve);
  app.get('/favicon.ico', serve);
  app.post('/api/admin/favicon', { bodyLimit: 400_000 }, async (req, reply) => {
    if (!requireUser(req, reply, { mutation: true, admin: true })) return;
    const body = req.body as { dataUrl?: unknown; reset?: boolean } | null;
    let asset: { mime: string; base64: string } | null = null;
    if (body?.reset !== true) {
      const match = typeof body?.dataUrl === 'string' && /^data:(image\/(?:png|jpeg|svg\+xml|x-icon|vnd.microsoft.icon));base64,([A-Za-z0-9+/]+={0,2})$/.exec(body.dataUrl);
      if (!match) return reply.code(400).send({ error: { message: 'Expected a PNG, ICO, SVG, or JPG dataUrl' } });
      const bytes = Buffer.from(match[2], 'base64');
      const mime = match[1];
      const svg = bytes.toString('utf8');
      const valid = mime === 'image/png' ? bytes.subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')) : mime === 'image/jpeg' ? bytes[0]===255 && bytes[1]===216 && bytes[2]===255 : mime.includes('icon') ? bytes.subarray(0,4).equals(Buffer.from([0,0,1,0])) : /^\s*(?:<\?xml[^>]*>\s*)?<svg[\s>]/i.test(svg) && !/<(?:script|foreignObject|iframe|image|use)\b|\bon\w+\s*=|(?:href|url\s*\(|<!DOCTYPE|<!ENTITY)/i.test(svg);
      if (!valid || bytes.length > 256*1024 || bytes.length < 4) return reply.code(400).send({ error: { message: 'Invalid icon format or size (max 256 KB); SVG must be standalone without scripts or external references' } });
      asset = { mime, base64: bytes.toString('base64') };
    }
    const faviconUrl = '/api/public/favicon?v=' + randomUUID();
    const event = ctx.db.transaction(() => {
      if (asset) ctx.db.prepare("INSERT INTO settings(key,value_json,version,updated_at) VALUES('favicon_asset',?,1,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,version=settings.version+1,updated_at=excluded.updated_at").run(JSON.stringify(asset), Date.now());
      else ctx.db.prepare("DELETE FROM settings WHERE key='favicon_asset'").run();
      const settings = getSettings(ctx.db); settings.organization.faviconUrl = faviconUrl; saveSettings(ctx.db, settings);
      return insertEvent(ctx.db, 'settings.changed', {});
    })();
    ctx.bus.publish(event);
    return { faviconUrl };
  });
}

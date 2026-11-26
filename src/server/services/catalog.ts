// Дерево причин обращения: загрузка, эффективное дерево киоска, CRUD, перемещение с защитой от циклов.
import type { Db } from '../db/connection';
import { uuid, nowMs } from '../util/time';
import type { NodeType, ReasonNodeDto } from '../../shared/dto';

export const MAX_TREE_NODES = 10000;

interface ReasonRow {
  id: string;
  parent_id: string | null;
  node_type: NodeType;
  service_id: string | null;
  title: string;
  subtitle: string | null;
  confirmation_text: string | null;
  icon_key: string | null;
  color: string | null;
  sort_order: number;
  enabled: number;
  version: number;
}

function toDto(r: ReasonRow): ReasonNodeDto {
  return {
    id: r.id,
    parentId: r.parent_id,
    nodeType: r.node_type,
    serviceId: r.service_id,
    title: r.title,
    subtitle: r.subtitle,
    confirmationText: r.confirmation_text,
    iconKey: r.icon_key,
    color: r.color,
    sortOrder: r.sort_order,
    enabled: r.enabled === 1,
    version: r.version,
  };
}

export function listAllReasons(db: Db): ReasonNodeDto[] {
  const rows = db
    .prepare(
      `SELECT r.*, s.enabled AS service_enabled FROM reasons r
       LEFT JOIN services s ON s.id = r.service_id
       ORDER BY r.sort_order, r.id`,
    )
    .all() as ReasonRow[];
  return rows.map(toDto);
}

/**
 * Эффективное дерево для киоска/стойки: только включённые узлы с включёнными предками,
 * action только с включённой услугой; пустые категории вырезаны.
 */
export function effectiveTree(db: Db): ReasonNodeDto[] {
  const all = listAllReasons(db).filter((n) => n.enabled);
  const serviceEnabled = new Map<string, boolean>();
  for (const s of db.prepare('SELECT id, enabled FROM services').all() as { id: string; enabled: number }[]) {
    serviceEnabled.set(s.id, s.enabled === 1);
  }
  const actions = all.filter((n) => n.nodeType === 'action' && n.serviceId && serviceEnabled.get(n.serviceId) === true);
  const categories = all.filter((n) => n.nodeType === 'category');
  const byParent = new Map<string | null, ReasonNodeDto[]>();
  for (const c of categories) {
    const list = byParent.get(c.parentId) ?? [];
    list.push(c);
    byParent.set(c.parentId, list);
  }
  const actionParentHasLiveChild = new Set<string | null>();
  // снизу вверх: категория живая, если под ней есть живой action или живая категория
  const live = new Set<string>();
  for (const a of actions) if (a.parentId) actionParentHasLiveChild.add(a.parentId);
  let changed = true;
  while (changed) {
    changed = false;
    for (const c of categories) {
      if (live.has(c.id)) continue;
      const hasLiveChild = (byParent.get(c.id) ?? []).some((k) => live.has(k.id)) || actionParentHasLiveChild.has(c.id);
      if (hasLiveChild) {
        live.add(c.id);
        changed = true;
      }
    }
  }
  const keep = new Set<string>([...actions.map((a) => a.id), ...live]);
  // Целостность цепочки: узел виден, только если ВСЕ его предки включены.
  const enabledMap = new Map(all.map((n) => [n.id, n]));
  const chainOk = (n: ReasonNodeDto): boolean => {
    let cursor = n.parentId;
    while (cursor) {
      const parent = enabledMap.get(cursor);
      if (!parent) return false;
      cursor = parent.parentId;
    }
    return true;
  };
  let result = all.filter((n) => keep.has(n.id) && chainOk(n));
  // Итеративно вырезаем категории, под которыми не осталось видимых узлов.
  for (let pass = 0; pass < 20; pass++) {
    const childOf = new Set(result.filter((n) => n.parentId).map((n) => n.parentId as string));
    const next = result.filter((n) => n.nodeType === 'action' || childOf.has(n.id));
    if (next.length === result.length) break;
    result = next;
  }
  return result;
}

export interface CreateReasonInput {
  parentId: string | null;
  nodeType: NodeType;
  serviceId: string | null;
  title: string;
  subtitle?: string | null;
  confirmationText?: string | null;
  iconKey?: string | null;
  color?: string | null;
}

function validateNode(db: Db, input: { parentId: string | null; nodeType: NodeType; serviceId: string | null; title: string }): void {
  const title = (input.title || '').trim();
  if (!title || title.length > 120) throw badRequest('title: 1-120 characters required');
  if (input.nodeType === 'action') {
    if (!input.serviceId) throw badRequest('action requires serviceId');
    const svc = db.prepare('SELECT id FROM services WHERE id = ?').get(input.serviceId);
    if (!svc) throw badRequest('Service not found');
    if (input.parentId) {
      const parent = db.prepare('SELECT node_type FROM reasons WHERE id = ?').get(input.parentId) as { node_type: NodeType } | undefined;
      if (!parent) throw badRequest('Parent node not found');
      if (parent.node_type !== 'category') throw badRequest('Parent node must be a category');
    }
  } else {
    if (input.serviceId) throw badRequest('Category nodes cannot be linked to a service');
    if (input.parentId) {
      const parent = db.prepare('SELECT node_type FROM reasons WHERE id = ?').get(input.parentId) as { node_type: NodeType } | undefined;
      if (!parent) throw badRequest('Parent node not found');
      if (parent.node_type !== 'category') throw badRequest('Parent node must be a category');
    }
  }
}

export function badRequest(message: string): Error & { statusCode: number; code: string } {
  const err = new Error(message) as Error & { statusCode: number; code: string };
  err.statusCode = 400;
  err.code = 'VALIDATION';
  return err;
}

export function conflict(message: string, code = 'CONFLICT'): Error & { statusCode: number; code: string } {
  const err = new Error(message) as Error & { statusCode: number; code: string };
  err.statusCode = 409;
  err.code = code;
  return err;
}

export function createReason(db: Db, input: CreateReasonInput): ReasonNodeDto {
  validateNode(db, input);
  const count = (db.prepare('SELECT COUNT(*) AS c FROM reasons').get() as { c: number }).c;
  if (count >= MAX_TREE_NODES) throw conflict('Reason tree node limit reached');
  const maxSort = (db.prepare('SELECT COALESCE(MAX(sort_order),0) AS m FROM reasons WHERE parent_id IS ?').get(input.parentId) as { m: number }).m;
  const id = uuid();
  const now = nowMs();
  db.prepare(
    `INSERT INTO reasons (id, parent_id, node_type, service_id, title, subtitle, confirmation_text, icon_key, color, sort_order, enabled, version, created_at, updated_at)
     VALUES (?,?,?,?,?,?,?,?,?,?,1,1,?,?)`,
  ).run(
    id,
    input.parentId,
    input.nodeType,
    input.nodeType === 'action' ? input.serviceId : null,
    input.title.trim(),
    input.subtitle?.trim() || null,
    input.confirmationText?.trim() || null,
    input.iconKey || null,
    normalizeColor(input.color),
    maxSort + 10,
    now,
    now,
  );
  return getReason(db, id)!;
}

function normalizeColor(color?: string | null): string | null {
  if (!color) return null;
  return /^#[0-9a-fA-F]{6}$/.test(color) ? color.toLowerCase() : null;
}

export function getReason(db: Db, id: string): ReasonNodeDto | null {
  const row = db.prepare('SELECT * FROM reasons WHERE id = ?').get(id) as ReasonRow | undefined;
  return row ? toDto(row) : null;
}

export function patchReason(
  db: Db,
  id: string,
  patch: Partial<{ title: string; subtitle: string | null; confirmationText: string | null; iconKey: string | null; color: string | null; enabled: boolean; serviceId: string | null; version: number }>,
): ReasonNodeDto {
  const current = getReason(db, id);
  if (!current) throw notFound('Reason node not found');
  if (patch.version !== undefined && patch.version !== current.version) throw conflict('Reason node was modified by another administrator', 'VERSION_CONFLICT');
  const title = patch.title !== undefined ? patch.title.trim() : current.title;
  if (!title || title.length > 120) throw badRequest('title: 1-120 characters required');
  let serviceId = current.serviceId;
  if (patch.serviceId !== undefined && current.nodeType === 'action') {
    if (!patch.serviceId) throw badRequest('action requires a service');
    const svc = db.prepare('SELECT id FROM services WHERE id = ?').get(patch.serviceId);
    if (!svc) throw badRequest('Service not found');
    serviceId = patch.serviceId;
  }
  db.prepare(
    `UPDATE reasons SET title=?, subtitle=?, confirmation_text=?, icon_key=?, color=?, service_id=?, enabled=?, version=version+1, updated_at=? WHERE id=?`,
  ).run(
    title,
    patch.subtitle !== undefined ? patch.subtitle?.trim() || null : current.subtitle,
    patch.confirmationText !== undefined ? patch.confirmationText?.trim() || null : current.confirmationText,
    patch.iconKey !== undefined ? patch.iconKey || null : current.iconKey,
    patch.color !== undefined ? normalizeColor(patch.color) : current.color,
    current.nodeType === 'action' ? serviceId : null,
    patch.enabled === undefined ? (current.enabled ? 1 : 0) : patch.enabled ? 1 : 0,
    nowMs(),
    id,
  );
  return getReason(db, id)!;
}

/** Перемещение: новый родитель и/или позиция перед beforeId. Циклы запрещены. */
export function moveReason(db: Db, id: string, parentId: string | null, beforeId: string | null, version: number): ReasonNodeDto {
  const node = getReason(db, id);
  if (!node) throw notFound('Reason node not found');
  if (version !== node.version) throw conflict('Reason node was modified by another administrator', 'VERSION_CONFLICT');
  if (beforeId === id) throw badRequest('Cannot place a node before itself');
  if (parentId === id) throw badRequest('Cannot set a node as its own parent');
  if (parentId) {
    const parent = getReason(db, parentId);
    if (!parent) throw badRequest('Target parent node not found');
    if (parent.nodeType !== 'category') throw badRequest('Parent node must be a category');
    // Cycle check: parent cannot be a descendant of id.
    let cursor: string | null = parentId;
    while (cursor) {
      if (cursor === id) throw conflict('Move would create a cycle in the reason tree', 'CYCLE');
      const up = db.prepare('SELECT parent_id FROM reasons WHERE id = ?').get(cursor) as { parent_id: string | null } | undefined;
      cursor = up?.parent_id ?? null;
    }
  }
  if (beforeId) {
    const before = getReason(db, beforeId);
    if (!before) throw badRequest('beforeId node not found');
  }
  const siblings = (
    db.prepare('SELECT id FROM reasons WHERE parent_id IS ? AND id != ? ORDER BY sort_order, id').all(parentId, id) as { id: string }[]
  ).map((r) => r.id);
  const insertAt = beforeId ? Math.max(0, siblings.indexOf(beforeId)) : siblings.length;
  const ordered = [...siblings.slice(0, insertAt), id, ...siblings.slice(insertAt)];
  const update = db.prepare('UPDATE reasons SET parent_id = ?, sort_order = ?, version = version + 1, updated_at = ? WHERE id = ?');
  const now = nowMs();
  ordered.forEach((sid, index) => update.run(parentId, (index + 1) * 10, now, sid));
  return getReason(db, id)!;
}

export function deleteReason(db: Db, id: string): void {
  const node = getReason(db, id);
  if (!node) throw notFound('Reason node not found');
  const children = (db.prepare('SELECT COUNT(*) AS c FROM reasons WHERE parent_id = ?').get(id) as { c: number }).c;
  if (children > 0) throw conflict('Node has child items; move or delete them first', 'HAS_CHILDREN');
  const used = (db.prepare('SELECT COUNT(*) AS c FROM tickets WHERE reason_id = ?').get(id) as { c: number }).c;
  if (used > 0) throw conflict('Node is referenced by issued tickets; disable it instead of deleting', 'IN_USE');
  db.prepare('DELETE FROM reasons WHERE id = ?').run(id);
}

export function notFound(message: string): Error & { statusCode: number; code: string } {
  const err = new Error(message) as Error & { statusCode: number; code: string };
  err.statusCode = 404;
  err.code = 'NOT_FOUND';
  return err;
}
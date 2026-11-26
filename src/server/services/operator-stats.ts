import type { Db } from '../db/connection';
import type { OperatorStatsDto } from '../../shared/dto';
import { currentBusinessDate } from './queue';

export function operatorStats(db: Db, userId: string): OperatorStatsDto {
  const day = currentBusinessDate(db);
  const waiting = db.prepare(`SELECT service_id AS serviceId, service_name_snapshot AS serviceName, queue_entered_at AS createdAt FROM tickets WHERE business_date=? AND status='waiting'`).all(day) as { serviceId: string; serviceName: string; createdAt: number }[];
  const completed = db.prepare(`SELECT t.service_id AS serviceId, t.service_name_snapshot AS serviceName, t.display_number AS displayNumber, t.status,
    t.finished_at AS finishedAt, CASE WHEN t.serving_at IS NOT NULL THEN MAX(0, (t.finished_at-t.serving_at)/1000.0) ELSE NULL END AS durationSec
    FROM tickets t WHERE t.business_date=? AND t.status IN ('done','no_show') AND
    COALESCE((SELECT a.actor_user_id FROM audit a WHERE a.entity_id=t.id AND a.action IN ('ticket.complete','ticket.no_show','ticket.no_show_timeout') ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1),
    (SELECT c.operator_id FROM calls c WHERE c.ticket_id=t.id ORDER BY c.created_at DESC, c.rowid DESC LIMIT 1))=?
    ORDER BY t.finished_at DESC, t.id`).all(day, userId) as { serviceId: string; serviceName: string; displayNumber: string; status: string; finishedAt: number; durationSec: number | null }[];
  const group = (rows: { serviceId: string; serviceName: string }[]) => {
    const map = new Map<string, { serviceId: string; serviceName: string; count: number }>();
    for (const row of rows) { const item = map.get(row.serviceId) ?? { serviceId: row.serviceId, serviceName: row.serviceName, count: 0 }; item.count++; map.set(row.serviceId, item); }
    return [...map.values()].sort((a,b) => b.count-a.count || a.serviceName.localeCompare(b.serviceName));
  };
  const done = completed.filter(t => t.status === 'done');
  const durations = done.flatMap(t => t.durationSec === null ? [] : [t.durationSec]);
  return { queue: { totalWaiting: waiting.length, longestWaitSec: waiting.length ? Math.max(0, Math.floor((Date.now()-waiting.reduce((min,t) => Math.min(min,t.createdAt), Infinity))/1000)) : null, byService: group(waiting) },
    shift: { totalCompleted: done.length, totalNoShow: completed.length-done.length, avgServiceSec: durations.length ? Math.round(durations.reduce((a,b) => a+b,0)/durations.length) : null, byService: group(done), recentTickets: done.slice(0,8).map(t => ({ displayNumber: t.displayNumber, serviceName: t.serviceName, durationSec: Math.round(t.durationSec ?? 0), finishedAt: t.finishedAt })) } };
}

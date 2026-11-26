// PrintService: очередь заданий печати, последовательный worker, повтор только явный.
import type { Db } from '../db/connection';
import { conflict, notFound } from '../services/catalog';
import { insertAudit, insertEvent, type EventBus } from '../services/events';
import { getSettings } from '../services/settings';
import { computeQueueView } from '../services/queue';
import { nowMs, uuid } from '../util/time';
import type { PrintDocument, PrintDriver } from './print-driver';
import type { PrintJobData } from './print-driver';

interface JobRow {
  id: string;
  ticket_id: string;
  driver: string;
  status: 'queued' | 'printing' | 'succeeded' | 'failed' | 'unknown';
  copies: number;
  attempts: number;
  document_json: string;
}

export class PrintService {
  private busy = false;
  private timer: NodeJS.Timeout | null = null;
  private stopping = false;

  constructor(private db: Db, private driver: PrintDriver, private bus: EventBus) {}

  start(): void {
    // После аварийного рестарта printing → unknown: автоматически не повторяем.
    const stuck = this.db.prepare("SELECT id FROM print_jobs WHERE status='printing'").all() as { id: string }[];
    if (stuck.length > 0) {
      this.db.prepare("UPDATE print_jobs SET status='unknown', error_code='restart' WHERE status='printing'").run();
    }
    this.timer = setInterval(() => {
      void this.pump();
    }, 500);
  }

  async stop(): Promise<void> {
    this.stopping = true;
    if (this.timer) clearInterval(this.timer);
    await this.driver.close();
  }

  /** Replaces the active print driver at runtime when admin print settings change. */
  async setDriver(nextDriver: PrintDriver): Promise<void> {
    const prev = this.driver;
    this.driver = nextDriver;
    try {
      await prev.close();
    } catch {
      /* ignore close errors from replaced driver */
    }
  }

  async health() {
    return this.driver.health();
  }

  /** Creates a print job for an existing ticket. Idempotency is enforced at the route layer. */
  enqueue(ticketId: string, copies: number, actor: { userId: string | null; kind: string; requestId?: string }): { jobId: string; status: string } {
    const settings = getSettings(this.db);
    if (!settings.print.enabled) throw conflict('Printing is disabled in settings', 'PRINT_DISABLED');
    const ticket = this.db
      .prepare('SELECT id, business_date, display_number, service_name_snapshot, reason_title_snapshot, created_at FROM tickets WHERE id = ?')
      .get(ticketId) as { id: string; business_date: string; display_number: string; service_name_snapshot: string; reason_title_snapshot: string | null; created_at: number } | undefined;
    if (!ticket) throw notFound('Ticket not found');
    const position = computeQueueView(this.db, ticket.business_date, settings).positions.get(ticketId);
    const document: PrintDocument = {
      ticketDesign: settings.print.ticketDesign ?? 'standard',
      timezone: settings.organization.timezone,
      organization: settings.organization.name,
      number: ticket.display_number,
      service: ticket.service_name_snapshot,
      reason: ticket.reason_title_snapshot,
      issuedAt: ticket.created_at,
      position: position?.position ?? null,
      etaText: position?.etaSec == null ? null : `${Math.ceil(position.etaSec / 60)} min`,
      footer: settings.print.footer,
      headerText: settings.print.headerText, subHeaderText: settings.print.subHeaderText,
      showService: settings.print.showService, showReason: settings.print.showReason,
      showDateTime: settings.print.showDateTime, showPosition: settings.print.showPosition,
      showEta: settings.print.showEta, customText: settings.print.customText, paperWidth: settings.print.paperWidth,
    };
    const id = uuid();
    this.db
      .prepare(
        `INSERT INTO print_jobs (id, ticket_id, driver, status, copies, attempts, document_json, created_at)
         VALUES (?,?,?, 'queued', ?, 0, ?, ?)`,
      )
      .run(id, ticketId, this.driver.name, Math.min(3, Math.max(1, copies)), JSON.stringify(document), nowMs());
    insertAudit(this.db, { actorUserId: actor.userId, actorKind: actor.kind, action: 'print.enqueue', entityType: 'print_job', entityId: id, after: { ticketId, copies }, requestId: actor.requestId });
    return { jobId: id, status: 'queued' };
  }

  getJob(jobId: string): { id: string; ticketId: string; status: string; attempts: number; errorCode: string | null } | null {
    const row = this.db.prepare('SELECT id, ticket_id, status, attempts, error_code FROM print_jobs WHERE id = ?').get(jobId) as
      | { id: string; ticket_id: string; status: string; attempts: number; error_code: string | null }
      | undefined;
    if (!row) return null;
    return { id: row.id, ticketId: row.ticket_id, status: row.status, attempts: row.attempts, errorCode: row.error_code };
  }

  jobsForTicket(ticketId: string): { id: string; status: string; createdAt: number }[] {
    const rows = this.db.prepare('SELECT id, status, created_at FROM print_jobs WHERE ticket_id = ? ORDER BY created_at DESC LIMIT 10').all(ticketId) as {
      id: string;
      status: string;
      created_at: number;
    }[];
    return rows.map((r) => ({ id: r.id, status: r.status, createdAt: r.created_at }));
  }

  /** Explicit retry for failed/unknown jobs; warns about potential paper duplicates. */
  retry(jobId: string, actor: { userId: string; requestId?: string }): { jobId: string; status: string; warning: string } {
    const job = this.getJob(jobId);
    if (!job) throw notFound('Print job not found');
    if (job.status !== 'failed' && job.status !== 'unknown') throw conflict('Retry is only allowed for failed or unknown jobs', 'BAD_STATE');
    this.db.prepare("UPDATE print_jobs SET status='queued', error_code=NULL WHERE id=?").run(jobId);
    insertAudit(this.db, { actorUserId: actor.userId, actorKind: 'user', action: 'print.retry', entityType: 'print_job', entityId: jobId, requestId: actor.requestId });
    return { jobId, status: 'queued', warning: 'Printer may have already processed this job — a duplicate paper ticket is possible' };
  }

  private async pump(): Promise<void> {
    if (this.busy || this.stopping) return;
    this.busy = true;
    try {
      const job = this.db.prepare("SELECT * FROM print_jobs WHERE status='queued' ORDER BY created_at LIMIT 1").get() as JobRow | undefined;
      if (!job) return;
      this.db.prepare("UPDATE print_jobs SET status='printing', attempts=attempts+1 WHERE id=? AND status='queued'").run(job.id);
      const data: PrintJobData = {
        jobId: job.id,
        ticketId: job.ticket_id,
        idempotencyKey: job.id,
        copies: job.copies,
        document: JSON.parse(job.document_json) as PrintDocument,
        templateVersion: 1,
      };
      let status: 'succeeded' | 'failed' | 'unknown' = 'succeeded';
      let errorCode: string | null = null;
      try {
        const result = await this.driver.print(data);
        status = result.diagnostic ? 'failed' : result.status === 'accepted' ? 'unknown' : 'succeeded';
        errorCode = result.diagnostic ?? (result.status === 'accepted' ? 'spooler_accepted' : null);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        if (/timeout|ETIMEDOUT|ECONNRESET|abort/i.test(message)) {
          status = 'unknown';
          errorCode = 'timeout';
        } else {
          status = 'failed';
          errorCode = message.slice(0, 200);
        }
      }
      const envelopes = this.db.transaction(() => {
        this.db.prepare('UPDATE print_jobs SET status=?, error_code=?, completed_at=? WHERE id=?').run(status, errorCode, nowMs(), job.id);
        return [insertEvent(this.db, 'print.updated', { jobId: job.id, ticketId: job.ticket_id, status })];
      })();
      this.bus.publishAll(envelopes);
    } finally {
      this.busy = false;
    }
  }
}
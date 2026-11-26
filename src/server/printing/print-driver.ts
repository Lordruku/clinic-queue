// PrintDriver contract. The queue domain stays decoupled from printer hardware.
import type { TicketDesign } from '../../shared/dto';
import type { Locale } from '../../shared/i18n';

export interface PrintDocument {
  ticketDesign?: TicketDesign;
  locale?: Locale;
  timezone?: string;
  headerText?: string;
  subHeaderText?: string;
  showService?: boolean;
  showReason?: boolean;
  showDateTime?: boolean;
  showPosition?: boolean;
  showEta?: boolean;
  customText?: string;
  paperWidth?: '80mm' | '58mm';
  organization: string;
  number: string;
  service: string;
  reason: string | null;
  issuedAt: number;
  position: number | null;
  etaText: string | null;
  footer: string;
}

export interface PrintJobData {
  jobId: string;
  ticketId: string;
  idempotencyKey: string;
  copies: number;
  document: PrintDocument;
  templateVersion: number;
}

export interface PrintDriverResult {
  status: 'accepted' | 'completed';
  externalJobId?: string;
  diagnostic?: string;
}

export interface PrintDriver {
  name: string;
  capabilities(): { supportsCopies: boolean; supportsStatus: boolean; supportsIdempotency: boolean };
  health(): Promise<{ state: 'ready' | 'degraded' | 'unavailable'; detail: string }>;
  print(job: PrintJobData): Promise<PrintDriverResult>;
  getStatus?(externalJobId: string): Promise<'pending' | 'printed' | 'failed'>;
  close(): Promise<void>;
}

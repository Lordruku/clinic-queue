import type { Db } from './connection';
import { nowMs } from '../util/time';

export const DEMO_CATALOG = [
  {
    key: 'consult-initial',
    group: 'Medical Consultations',
    title: 'Initial Check-Up',
    subtitle: 'Full patient intake (~30 min)',
    name: 'Medical: Initial Check-Up',
    prefix: 'MC',
    duration: 1800,
    priority: 0,
    icon: 'heart',
    color: '#0ea5e9',
    confirmation: 'Comprehensive initial medical check-up and patient intake.',
  },
  {
    key: 'consult-followup',
    group: 'Medical Consultations',
    title: 'Follow-Up Visit',
    subtitle: 'Scheduled review (~15 min)',
    name: 'Medical: Follow-Up Visit',
    prefix: 'FU',
    duration: 900,
    priority: 10,
    icon: 'user',
    color: '#0284c7',
    confirmation: 'Scheduled physician follow-up and diagnostic review.',
  },
  {
    key: 'consult-lab',
    group: 'Medical Consultations',
    title: 'Lab & Blood Work',
    subtitle: 'Fast-track sample (~5 min)',
    name: 'Medical: Lab & Blood Work',
    prefix: 'LB',
    duration: 300,
    priority: 30,
    icon: 'clock',
    color: '#06b6d4',
    confirmation: 'Fast-track phlebotomy and laboratory sample collection.',
  },
  {
    key: 'consult-other',
    group: 'Medical Consultations',
    title: 'General Inquiry',
    subtitle: 'Referrals & info (~3 min)',
    name: 'Medical: General Inquiry',
    prefix: 'GI',
    duration: 180,
    priority: 30,
    icon: 'chat',
    color: '#3b82f6',
    confirmation: 'General clinical questions, referrals, and appointment scheduling.',
  },
  {
    key: 'express-screening',
    group: 'Express & Certificates',
    title: 'Preventive Screening',
    subtitle: 'Health assessment (~15 min)',
    name: 'Express: Preventive Screening',
    prefix: 'PS',
    duration: 900,
    priority: 10,
    icon: 'star',
    color: '#10b981',
    confirmation: 'Preventive and occupational health screening.',
  },
  {
    key: 'express-certificate',
    group: 'Express & Certificates',
    title: 'Medical Certificate',
    subtitle: 'Clearance & forms (~3 min)',
    name: 'Express: Medical Certificate',
    prefix: 'EC',
    duration: 180,
    priority: 30,
    icon: 'doc',
    color: '#059669',
    confirmation: 'Fitness-to-work, travel, or sports medical clearance certificate.',
  },
  {
    key: 'express-results',
    group: 'Express & Certificates',
    title: 'Lab Results Pickup',
    subtitle: 'Printed reports (~3 min)',
    name: 'Express: Lab Results Pickup',
    prefix: 'LR',
    duration: 180,
    priority: 30,
    icon: 'box',
    color: '#14b8a6',
    confirmation: 'Collection of printed diagnostic reports and laboratory results.',
  },
  {
    key: 'express-records',
    group: 'Express & Certificates',
    title: 'Records & Insurance',
    subtitle: 'Billing & claims (~3 min)',
    name: 'Express: Records & Insurance',
    prefix: 'IR',
    duration: 180,
    priority: 30,
    icon: 'card',
    color: '#6366f1',
    confirmation: 'Insurance claims, billing receipts, and patient record updates.',
  },
] as const;

const ROOT_CATEGORIES = [
  { title: 'Medical Consultations', subtitle: 'Check-ups, follow-ups & lab work', icon: 'heart', color: '#0ea5e9' },
  { title: 'Express & Certificates', subtitle: 'Fast-track certificates, results & insurance', icon: 'doc', color: '#10b981' },
] as const;

/** Explicit catalog initialization. Preserves historical ticket references; idempotent on repeat runs. */
export function setupDemoCatalog(db: Db): void {
  db.transaction(() => {
    const now = nowMs();
    db.prepare('UPDATE reasons SET enabled=0, version=version+1, updated_at=? WHERE enabled=1').run(now);
    db.prepare('UPDATE services SET enabled=0, version=version+1, updated_at=? WHERE enabled=1').run(now);
    const category = db.prepare(`INSERT INTO reasons (id,parent_id,node_type,service_id,title,subtitle,icon_key,color,sort_order,enabled,created_at,updated_at)
      VALUES (?,NULL,'category',NULL,?,?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=NULL,node_type='category',service_id=NULL,title=excluded.title,subtitle=excluded.subtitle,icon_key=excluded.icon_key,color=excluded.color,sort_order=excluded.sort_order,enabled=1,updated_at=excluded.updated_at`);
    const action = db.prepare(`INSERT INTO reasons (id,parent_id,node_type,service_id,title,subtitle,confirmation_text,icon_key,color,sort_order,enabled,created_at,updated_at)
      VALUES (?,?,'action',?,?,?,?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET parent_id=excluded.parent_id,node_type='action',service_id=excluded.service_id,title=excluded.title,subtitle=excluded.subtitle,confirmation_text=excluded.confirmation_text,icon_key=excluded.icon_key,color=excluded.color,sort_order=excluded.sort_order,enabled=1,updated_at=excluded.updated_at`);
    for (const [index, cat] of ROOT_CATEGORIES.entries()) {
      category.run('demo-category-' + index, cat.title, cat.subtitle, cat.icon, cat.color, (index + 1) * 10, now, now);
    }
    for (const [index, item] of DEMO_CATALOG.entries()) {
      const existing = db.prepare('SELECT id FROM services WHERE prefix=?').get(item.prefix) as { id: string } | undefined;
      const serviceId = existing?.id ?? 'demo-service-' + item.key;
      db.prepare(`INSERT INTO services (id,name,prefix,default_duration_sec,base_priority,description,enabled,created_at,updated_at)
        VALUES (?,?,?,?,?,?,1,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,prefix=excluded.prefix,default_duration_sec=excluded.default_duration_sec,base_priority=excluded.base_priority,description=excluded.description,enabled=1,updated_at=excluded.updated_at`)
        .run(serviceId, item.name, item.prefix, item.duration, item.priority, item.confirmation, now, now);
      const catIndex = item.group === ROOT_CATEGORIES[0].title ? 0 : 1;
      action.run(
        'demo-action-' + item.key,
        'demo-category-' + catIndex,
        serviceId,
        item.title,
        item.subtitle,
        item.confirmation,
        item.icon,
        item.color,
        (index % 4 + 1) * 10,
        now,
        now,
      );
      db.prepare('INSERT OR IGNORE INTO window_services (window_id,service_id) SELECT id,? FROM windows WHERE enabled=1').run(serviceId);
    }
    if ((db.pragma('foreign_key_check') as unknown[]).length) throw new Error('Foreign key integrity violation');
  })();
}

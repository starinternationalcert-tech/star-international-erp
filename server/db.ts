import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';

const DEFAULT_DB_PATH = path.resolve(process.cwd(), 'data', 'star_erp.db');
const configuredPath = process.env.SQLITE_DB_PATH?.trim();
export const DB_PATH = configuredPath
  ? path.resolve(process.cwd(), configuredPath)
  : DEFAULT_DB_PATH;

const dataDir = path.dirname(DB_PATH);
if (!fs.existsSync(dataDir)) {
  fs.mkdirSync(dataDir, { recursive: true });
}

export const UPLOAD_DIR = path.resolve(process.cwd(), 'data', 'uploads');
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA foreign_keys = ON;');
db.exec('PRAGMA journal_mode = WAL;');
db.exec('PRAGMA busy_timeout = 5000;');

export function initSchema(): void {
  db.exec(`
    -- 1. Organization Settings (Single-row configuration)
    CREATE TABLE IF NOT EXISTS settings (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      company_name TEXT NOT NULL DEFAULT 'Star International Certification Services',
      legal_name TEXT NOT NULL DEFAULT 'Star International Certification Services',
      tagline TEXT NOT NULL DEFAULT 'ISO Management System Certification & Compliance',
      email TEXT NOT NULL DEFAULT 'starinternationalcert@gmail.com',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      tax_label TEXT NOT NULL DEFAULT 'VAT/GST',
      default_tax_rate REAL NOT NULL DEFAULT 0,
      currency TEXT NOT NULL DEFAULT 'INR',
      quote_prefix TEXT NOT NULL DEFAULT 'SICS-QT',
      invoice_prefix TEXT NOT NULL DEFAULT 'SICS-INV',
      certificate_prefix TEXT NOT NULL DEFAULT 'SICS-CERT',
      renewal_alert_days INTEGER NOT NULL DEFAULT 60,
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 2. Partners (Must precede users for FK partner data isolation)
    CREATE TABLE IF NOT EXISTS partners (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      partner_code TEXT NOT NULL UNIQUE,
      company_name TEXT NOT NULL,
      contact_person TEXT NOT NULL,
      email TEXT NOT NULL,
      phone TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      commission_rate REAL NOT NULL DEFAULT 10,
      tier TEXT NOT NULL DEFAULT 'Standard' CHECK (tier IN ('Standard', 'Silver', 'Gold', 'Strategic')),
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Pending', 'Suspended')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 2b. Partner Per-Standard Base Pricing (Custom base fee per ISO standard per partner)
    CREATE TABLE IF NOT EXISTS partner_pricing (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      partner_id INTEGER NOT NULL REFERENCES partners(id) ON DELETE CASCADE,
      standard TEXT NOT NULL,
      base_price REAL NOT NULL DEFAULT 0 CHECK (base_price >= 0),
      notes TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(partner_id, standard)
    );

    -- 3. Users / Employees (Role-Based Access Control)
    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      full_name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      password_hash TEXT NOT NULL,
      password_salt TEXT NOT NULL,
      role TEXT NOT NULL CHECK (role IN ('admin', 'manager', 'accountant', 'employee', 'partner')),
      department TEXT NOT NULL DEFAULT 'Operations',
      job_title TEXT NOT NULL DEFAULT 'Staff',
      phone TEXT NOT NULL DEFAULT '',
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 4. Authenticated Sessions (Server-side hashed tokens)
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      token_hash TEXT NOT NULL UNIQUE,
      user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      expires_at TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 5. CRM & Leads
    CREATE TABLE IF NOT EXISTS leads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      company_name TEXT NOT NULL,
      contact_person TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'Through inbound',
      standard TEXT NOT NULL DEFAULT 'ISO 9001:2015',
      estimated_value REAL NOT NULL DEFAULT 0,
      stage TEXT NOT NULL DEFAULT 'New' CHECK (stage IN ('New', 'Contacted', 'Qualified', 'Proposal Sent', 'Negotiation', 'Won', 'Lost')),
      lead_status TEXT NOT NULL DEFAULT 'Pending' CHECK (lead_status IN ('Pending', 'Active')),
      converted_client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      converted_application_id INTEGER REFERENCES iso_applications(id) ON DELETE SET NULL,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
      next_follow_up TEXT,
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 6. Clients
    CREATE TABLE IF NOT EXISTS clients (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      client_code TEXT NOT NULL UNIQUE,
      company_name TEXT NOT NULL,
      industry TEXT NOT NULL DEFAULT '',
      contact_person TEXT NOT NULL,
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      address TEXT NOT NULL DEFAULT '',
      city TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      employee_count INTEGER NOT NULL DEFAULT 1,
      tax_id TEXT NOT NULL DEFAULT '',
      source TEXT NOT NULL DEFAULT 'Through inbound',
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      account_manager_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive', 'Prospect')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 7. Certification Bodies (Accreditation Bodies & CBs)
    CREATE TABLE IF NOT EXISTS certification_bodies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      code TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      accreditation TEXT NOT NULL DEFAULT '',
      country TEXT NOT NULL DEFAULT '',
      contact_person TEXT NOT NULL DEFAULT '',
      email TEXT NOT NULL DEFAULT '',
      phone TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '',
      standards_supported TEXT NOT NULL DEFAULT 'ISO 9001:2015, ISO 14001:2015, ISO 45001:2018',
      base_fee REAL NOT NULL DEFAULT 0,
      turnaround_days INTEGER NOT NULL DEFAULT 14,
      status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Inactive')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 8. ISO Applications
    CREATE TABLE IF NOT EXISTS iso_applications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      application_no TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      cb_id INTEGER REFERENCES certification_bodies(id) ON DELETE SET NULL,
      assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
      standard TEXT NOT NULL,
      audit_type TEXT NOT NULL DEFAULT 'Initial' CHECK (audit_type IN ('Initial', 'Surveillance 1', 'Surveillance 2', 'Recertification', 'Transfer')),
      scope TEXT NOT NULL,
      sites_count INTEGER NOT NULL DEFAULT 1,
      stage TEXT NOT NULL DEFAULT 'Certificate Issued' CHECK (stage IN ('Inquiry', 'Application Review', 'Stage 1 Audit', 'Stage 2 Audit', 'Non-Conformity Closure', 'Technical Review', 'Certificate Issued', 'Rejected')),
      audit_date TEXT,
      target_date TEXT,
      fee_amount REAL NOT NULL DEFAULT 0,
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 9. Document Management
    CREATE TABLE IF NOT EXISTS documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'Application Form' CHECK (category IN ('Application Form', 'Audit Report', 'Quality Manual', 'Certificate Draft', 'Contract', 'Invoice', 'ID/Registration', 'Other')),
      client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL,
      application_id INTEGER REFERENCES iso_applications(id) ON DELETE SET NULL,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      original_filename TEXT NOT NULL DEFAULT '',
      stored_filename TEXT NOT NULL DEFAULT '',
      mime_type TEXT NOT NULL DEFAULT '',
      file_size INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Pending Review' CHECK (status IN ('Pending Review', 'Approved', 'Revision Required', 'Archived')),
      notes TEXT NOT NULL DEFAULT '',
      uploaded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 10. Quotations
    CREATE TABLE IF NOT EXISTS quotations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quote_no TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      application_id INTEGER REFERENCES iso_applications(id) ON DELETE SET NULL,
      issue_date TEXT NOT NULL,
      valid_until TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      discount_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Draft' CHECK (status IN ('Draft', 'Sent', 'Approved', 'Rejected', 'Expired', 'Converted')),
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS quotation_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      quotation_id INTEGER NOT NULL REFERENCES quotations(id) ON DELETE CASCADE,
      description TEXT NOT NULL,
      quantity REAL NOT NULL DEFAULT 1,
      unit_price REAL NOT NULL DEFAULT 0,
      line_total REAL NOT NULL DEFAULT 0
    );

    -- 11. Accounts & Finance (Invoices + Payments)
    CREATE TABLE IF NOT EXISTS invoices (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_no TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      quotation_id INTEGER REFERENCES quotations(id) ON DELETE SET NULL,
      application_id INTEGER REFERENCES iso_applications(id) ON DELETE SET NULL,
      issue_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      currency TEXT NOT NULL DEFAULT 'INR',
      subtotal REAL NOT NULL DEFAULT 0,
      tax_rate REAL NOT NULL DEFAULT 0,
      tax_amount REAL NOT NULL DEFAULT 0,
      total_amount REAL NOT NULL DEFAULT 0,
      paid_amount REAL NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'Unpaid' CHECK (status IN ('Draft', 'Unpaid', 'Partial', 'Paid', 'Overdue', 'Void')),
      notes TEXT NOT NULL DEFAULT '',
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS payments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      invoice_id INTEGER NOT NULL REFERENCES invoices(id) ON DELETE CASCADE,
      amount REAL NOT NULL CHECK (amount > 0),
      payment_date TEXT NOT NULL,
      method TEXT NOT NULL DEFAULT 'Bank Transfer' CHECK (method IN ('Bank Transfer', 'Card', 'Cash', 'Cheque', 'Wire')),
      reference_no TEXT NOT NULL DEFAULT '',
      notes TEXT NOT NULL DEFAULT '',
      recorded_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 12. Certificates
    CREATE TABLE IF NOT EXISTS certificates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      certificate_no TEXT NOT NULL UNIQUE,
      client_id INTEGER NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      application_id INTEGER REFERENCES iso_applications(id) ON DELETE SET NULL,
      cb_id INTEGER REFERENCES certification_bodies(id) ON DELETE SET NULL,
      standard TEXT NOT NULL,
      scope TEXT NOT NULL,
      issue_date TEXT NOT NULL,
      surveillance_1_date TEXT,
      surveillance_2_date TEXT,
      expiry_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Valid' CHECK (status IN ('Valid', 'Expiring Soon', 'Suspended', 'Withdrawn', 'Expired')),
      notes TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 13. Tasks & Follow-ups
    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      module TEXT NOT NULL DEFAULT 'General',
      related_id INTEGER,
      assigned_to INTEGER REFERENCES users(id) ON DELETE SET NULL,
      partner_id INTEGER REFERENCES partners(id) ON DELETE SET NULL,
      priority TEXT NOT NULL DEFAULT 'Medium' CHECK (priority IN ('Low', 'Medium', 'High', 'Urgent')),
      status TEXT NOT NULL DEFAULT 'Open' CHECK (status IN ('Open', 'In Progress', 'Completed', 'Cancelled')),
      due_date TEXT,
      created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 14. Notifications
    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
      partner_id INTEGER REFERENCES partners(id) ON DELETE CASCADE,
      title TEXT NOT NULL,
      message TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT 'System',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- 15. Audit Log (Security & Compliance Traceability)
    CREATE TABLE IF NOT EXISTS audit_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
      action TEXT NOT NULL,
      entity TEXT NOT NULL,
      entity_id INTEGER,
      details TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    -- Helpful Indexes
    CREATE INDEX IF NOT EXISTS idx_sessions_token ON sessions(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_expiry ON sessions(expires_at);
    CREATE INDEX IF NOT EXISTS idx_leads_partner ON leads(partner_id);
    CREATE INDEX IF NOT EXISTS idx_leads_stage ON leads(stage);
    CREATE INDEX IF NOT EXISTS idx_clients_partner ON clients(partner_id);
    CREATE INDEX IF NOT EXISTS idx_apps_partner ON iso_applications(partner_id);
    CREATE INDEX IF NOT EXISTS idx_apps_stage ON iso_applications(stage);
    CREATE INDEX IF NOT EXISTS idx_docs_partner ON documents(partner_id);
    CREATE INDEX IF NOT EXISTS idx_quotes_partner ON quotations(partner_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_partner ON invoices(partner_id);
    CREATE INDEX IF NOT EXISTS idx_invoices_status ON invoices(status);
    CREATE INDEX IF NOT EXISTS idx_certs_partner ON certificates(partner_id);
    CREATE INDEX IF NOT EXISTS idx_certs_expiry ON certificates(expiry_date);
    CREATE INDEX IF NOT EXISTS idx_tasks_assigned ON tasks(assigned_to);
    CREATE INDEX IF NOT EXISTS idx_tasks_partner ON tasks(partner_id);
    CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id);
  `);

  // Safe migration for existing databases missing clients.source
  const clientCols = db.prepare(`PRAGMA table_info(clients)`).all() as Array<{ name: string }>;
  if (!clientCols.some((c) => c.name === 'source')) {
    db.exec(`ALTER TABLE clients ADD COLUMN source TEXT NOT NULL DEFAULT 'Through inbound'`);
    db.exec(`UPDATE clients SET source = 'Through partner' WHERE partner_id IS NOT NULL`);
  }

  // Safe migration for existing databases missing leads.lead_status / conversion links
  const leadCols = db.prepare(`PRAGMA table_info(leads)`).all() as Array<{ name: string }>;
  if (!leadCols.some((c) => c.name === 'lead_status')) {
    db.exec(`ALTER TABLE leads ADD COLUMN lead_status TEXT NOT NULL DEFAULT 'Pending'`);
    db.exec(`UPDATE leads SET lead_status = 'Active' WHERE stage = 'Won'`);
  }
  if (!leadCols.some((c) => c.name === 'converted_client_id')) {
    db.exec(`ALTER TABLE leads ADD COLUMN converted_client_id INTEGER REFERENCES clients(id) ON DELETE SET NULL`);
  }
  if (!leadCols.some((c) => c.name === 'converted_application_id')) {
    db.exec(`ALTER TABLE leads ADD COLUMN converted_application_id INTEGER REFERENCES iso_applications(id) ON DELETE SET NULL`);
  }
  db.exec(`CREATE INDEX IF NOT EXISTS idx_leads_status ON leads(lead_status)`);

  // Ensure any existing leads with next_follow_up appear in Tasks & Follow-ups
  db.exec(`
    INSERT INTO tasks (title, description, module, related_id, assigned_to, partner_id, priority, status, due_date, created_by)
    SELECT
      'Follow-up: ' || l.company_name,
      TRIM(l.contact_person || ' · ' || l.standard || CASE WHEN l.phone != '' THEN ' · ' || l.phone WHEN l.email != '' THEN ' · ' || l.email ELSE '' END),
      'CRM',
      l.id,
      l.assigned_to,
      l.partner_id,
      'Medium',
      CASE WHEN l.lead_status = 'Active' OR l.stage IN ('Won', 'Lost') THEN 'Completed' ELSE 'Open' END,
      l.next_follow_up,
      l.created_by
    FROM leads l
    WHERE l.next_follow_up IS NOT NULL
      AND TRIM(l.next_follow_up) != ''
      AND NOT EXISTS (
        SELECT 1 FROM tasks t WHERE t.module = 'CRM' AND t.related_id = l.id
      )
  `);

  // Ensure settings row exists
  const existingSettings = db.prepare('SELECT id FROM settings WHERE id = 1').get();
  if (!existingSettings) {
    db.prepare(`
      INSERT INTO settings (id, company_name, legal_name, email, currency, default_tax_rate)
      VALUES (1, 'Star International Certification Services', 'Star International Certification Services', 'starinternationalcert@gmail.com', 'INR', 0)
    `).run();
  }
}

export function nextSequence(table: string, prefix: string): string {
  const year = new Date().getFullYear();
  let countRow: { c: number } | undefined;
  switch (table) {
    case 'partners':
      countRow = db.prepare('SELECT COUNT(*) as c FROM partners').get() as { c: number };
      break;
    case 'clients':
      countRow = db.prepare('SELECT COUNT(*) as c FROM clients').get() as { c: number };
      break;
    case 'certification_bodies':
      countRow = db.prepare('SELECT COUNT(*) as c FROM certification_bodies').get() as { c: number };
      break;
    case 'iso_applications':
      countRow = db.prepare('SELECT COUNT(*) as c FROM iso_applications').get() as { c: number };
      break;
    case 'quotations':
      countRow = db.prepare('SELECT COUNT(*) as c FROM quotations').get() as { c: number };
      break;
    case 'invoices':
      countRow = db.prepare('SELECT COUNT(*) as c FROM invoices').get() as { c: number };
      break;
    case 'certificates':
      countRow = db.prepare('SELECT COUNT(*) as c FROM certificates').get() as { c: number };
      break;
    default:
      countRow = { c: 0 };
  }
  const num = String((countRow?.c ?? 0) + 1).padStart(4, '0');
  const suffix = Math.floor(Math.random() * 90 + 10);
  return `${prefix}-${year}-${num}${suffix}`;
}

export function logAudit(userId: number | null, action: string, entity: string, entityId: number | null, details = ''): void {
  db.prepare(`
    INSERT INTO audit_logs (user_id, action, entity, entity_id, details)
    VALUES (?, ?, ?, ?, ?)
  `).run(userId, action, entity, entityId, details.slice(0, 500));
}

export function pushNotification(
  title: string,
  message: string,
  category: string,
  targetUserId: number | null = null,
  targetPartnerId: number | null = null
): void {
  db.prepare(`
    INSERT INTO notifications (user_id, partner_id, title, message, category)
    VALUES (?, ?, ?, ?, ?)
  `).run(targetUserId, targetPartnerId, title.slice(0, 140), message.slice(0, 400), category.slice(0, 40));
}

initSchema();

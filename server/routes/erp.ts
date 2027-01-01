import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Router } from 'express';
import type { Request, Response } from 'express';
import { db, UPLOAD_DIR, nextSequence, logAudit, pushNotification } from '../db.ts';
import {
  requireAuth,
  requireRoles,
  getPartnerScopeId,
  isPartnerUser,
  hashPassword,
  verifyPassword,
  createSession,
  revokeSession,
  isValidEmail,
  isStrongPassword,
  type UserRole,
} from '../auth.ts';

export const authRouter = Router();
export const erpRouter = Router();

const VALID_ROLES: UserRole[] = ['admin', 'manager', 'accountant', 'employee', 'partner'];
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
  'text/csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/msword',
  'application/vnd.ms-excel',
]);

function str(v: unknown, max = 300): string {
  return typeof v === 'string' ? v.trim().slice(0, max) : '';
}

function num(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function intOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function csvCell(v: unknown): string {
  const raw = String(v ?? '');
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  const escaped = safe.replace(/"/g, '""');
  return `"${escaped}"`;
}

function sendCsv(res: Response, filename: string, headers: string[], rows: Array<Record<string, unknown>>): void {
  const safeName = filename.replace(/[^a-zA-Z0-9._-]/g, '_');
  const lines = [headers.map(csvCell).join(',')];
  for (const row of rows) {
    lines.push(headers.map((h) => csvCell(row[h])).join(','));
  }
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  res.send(lines.join('\r\n'));
}

function resolvePartnerIdForWrite(req: Request, requestedPartnerId: unknown): number | null {
  if (isPartnerUser(req.user!)) {
    return req.user!.partner_id;
  }
  return intOrNull(requestedPartnerId);
}

function recalcInvoiceStatus(invoiceId: number): void {
  const inv = db
    .prepare(`SELECT id, total_amount, due_date, status FROM invoices WHERE id = ?`)
    .get(invoiceId) as { id: number; total_amount: number; due_date: string; status: string } | undefined;
  if (!inv || inv.status === 'Void') return;

  const paidRow = db
    .prepare(`SELECT COALESCE(SUM(amount), 0) as s FROM payments WHERE invoice_id = ?`)
    .get(invoiceId) as { s: number };
  const paid = Math.round(paidRow.s * 100) / 100;
  const total = Math.round(inv.total_amount * 100) / 100;
  const today = new Date().toISOString().slice(0, 10);

  let nextStatus = inv.status;
  if (paid >= total && total > 0) {
    nextStatus = 'Paid';
  } else if (paid > 0) {
    nextStatus = inv.due_date < today ? 'Overdue' : 'Partial';
  } else if (inv.status !== 'Draft') {
    nextStatus = inv.due_date < today ? 'Overdue' : 'Unpaid';
  }

  db.prepare(
    `UPDATE invoices SET paid_amount = ?, status = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(paid, nextStatus, invoiceId);
}

function handleSqliteError(res: Response, err: unknown): void {
  const msg = err instanceof Error ? err.message : 'Database operation failed';
  if (msg.includes('UNIQUE constraint failed')) {
    res.status(409).json({ error: 'A record with that unique code or email already exists.' });
    return;
  }
  if (msg.includes('FOREIGN KEY constraint failed')) {
    res.status(400).json({ error: 'Referenced record does not exist or cannot be removed while linked.' });
    return;
  }
  if (msg.includes('CHECK constraint failed')) {
    res.status(400).json({ error: 'Invalid status, role, or field value supplied.' });
    return;
  }
  res.status(500).json({ error: 'Internal server error' });
}

// ============================================================================
// AUTHENTICATION ROUTES
// ============================================================================

authRouter.get('/status', (_req, res) => {
  const adminCount = (
    db.prepare(`SELECT COUNT(*) as c FROM users WHERE role = 'admin'`).get() as { c: number }
  ).c;
  const userCount = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
  const settings = db
    .prepare(`SELECT company_name, tagline, email, currency FROM settings WHERE id = 1`)
    .get();
  res.json({
    needsSetup: adminCount === 0 && userCount === 0,
    hasBootstrapEnv: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
    settings,
  });
});

authRouter.post('/setup', (req, res) => {
  const existingUsers = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
  const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim() || '';

  if (existingUsers > 0 && !envPasscode) {
    res.status(409).json({ error: 'Initial administrator setup has already been completed.' });
    return;
  }

  const fullName = str(req.body?.full_name, 120);
  const email = str(req.body?.email, 160).toLowerCase();
  const password = String(req.body?.password ?? '');
  const bootstrapPasscode = String(req.body?.bootstrap_passcode ?? '');

  if (envPasscode) {
    const a = Buffer.from(bootstrapPasscode);
    const b = Buffer.from(envPasscode);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      res.status(403).json({ error: 'Invalid bootstrap passcode.' });
      return;
    }
  }

  if (!fullName || !isValidEmail(email) || !isStrongPassword(password)) {
    res.status(400).json({ error: 'Provide a full name, valid email, and password (8+ characters).' });
    return;
  }

  try {
    const { hash, salt } = hashPassword(password);
    let userId: number;
    db.exec('BEGIN IMMEDIATE');
    try {
      const countCheck = (db.prepare(`SELECT COUNT(*) as c FROM users`).get() as { c: number }).c;
      if (countCheck > 0 && !envPasscode) {
        db.exec('ROLLBACK');
        res.status(409).json({ error: 'Setup already completed.' });
        return;
      }
      const existingByEmail = db.prepare(`SELECT id FROM users WHERE email = ?`).get(email) as { id: number } | undefined;
      if (existingByEmail && envPasscode) {
        db.prepare(
          `UPDATE users SET full_name = ?, password_hash = ?, password_salt = ?, role = 'admin', is_active = 1, updated_at = datetime('now') WHERE id = ?`
        ).run(fullName, hash, salt, existingByEmail.id);
        userId = existingByEmail.id;
      } else {
        const result = db
          .prepare(
            `INSERT INTO users (full_name, email, password_hash, password_salt, role, department, job_title, is_active)
             VALUES (?, ?, ?, ?, 'admin', 'Executive', 'Administrator', 1)`
          )
          .run(fullName, email, hash, salt);
        userId = Number(result.lastInsertRowid);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    const session = createSession(userId);
    logAudit(userId, 'SETUP', 'users', userId, 'Initial administrator account claimed');
    pushNotification(
      'Welcome to Star International ERP',
      'Your administrator account is active and connected to the free-tier local SQLite database.',
      'System',
      userId
    );
    const user = db
      .prepare(
        `SELECT id, full_name, email, role, department, job_title, phone, partner_id, is_active FROM users WHERE id = ?`
      )
      .get(userId);
    res.status(201).json({ token: session.token, expiresAt: session.expiresAt, user });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

authRouter.post('/login', (req, res) => {
  const email = str(req.body?.email, 160).toLowerCase();
  const password = String(req.body?.password ?? '');
  if (!isValidEmail(email) || !password) {
    res.status(400).json({ error: 'Enter your email and password.' });
    return;
  }

  const row = db
    .prepare(
      `SELECT id, full_name, email, password_hash, password_salt, role, department, job_title, phone, partner_id, is_active
       FROM users WHERE email = ?`
    )
    .get(email) as
    | {
        id: number;
        full_name: string;
        email: string;
        password_hash: string;
        password_salt: string;
        role: UserRole;
        department: string;
        job_title: string;
        phone: string;
        partner_id: number | null;
        is_active: number;
      }
    | undefined;

  if (!row || !verifyPassword(password, row.password_hash, row.password_salt)) {
    res.status(401).json({ error: 'Invalid email or password.' });
    return;
  }
  if (!row.is_active) {
    res.status(403).json({ error: 'Your account has been deactivated. Contact an administrator.' });
    return;
  }

  const session = createSession(row.id);
  logAudit(row.id, 'LOGIN', 'users', row.id, 'Signed in');
  res.json({
    token: session.token,
    expiresAt: session.expiresAt,
    user: {
      id: row.id,
      full_name: row.full_name,
      email: row.email,
      role: row.role,
      department: row.department,
      job_title: row.job_title,
      phone: row.phone,
      partner_id: row.partner_id,
      is_active: row.is_active,
    },
  });
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json({ user: req.user });
});

authRouter.post('/logout', requireAuth, (req, res) => {
  if (req.sessionTokenHash) {
    revokeSession(req.sessionTokenHash);
  }
  res.json({ ok: true });
});

authRouter.post('/change-password', requireAuth, (req, res) => {
  const currentPassword = String(req.body?.current_password ?? '');
  const newPassword = String(req.body?.new_password ?? '');
  if (!isStrongPassword(newPassword)) {
    res.status(400).json({ error: 'New password must be at least 8 characters long.' });
    return;
  }
  const row = db
    .prepare(`SELECT password_hash, password_salt FROM users WHERE id = ?`)
    .get(req.user!.id) as { password_hash: string; password_salt: string };
  if (!verifyPassword(currentPassword, row.password_hash, row.password_salt)) {
    res.status(400).json({ error: 'Current password is incorrect.' });
    return;
  }
  const { hash, salt } = hashPassword(newPassword);
  db.prepare(
    `UPDATE users SET password_hash = ?, password_salt = ?, updated_at = datetime('now') WHERE id = ?`
  ).run(hash, salt, req.user!.id);
  logAudit(req.user!.id, 'PASSWORD_CHANGE', 'users', req.user!.id, 'Updated account password');
  res.json({ ok: true });
});

// ============================================================================
// LOOKUPS (Shared lightweight dropdown options scoped by role)
// ============================================================================

erpRouter.get('/lookups', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const isPartner = partnerScope !== null;

  const clients = db
    .prepare(
      `SELECT id, client_code, company_name, partner_id FROM clients ${
        isPartner ? 'WHERE partner_id = ?' : ''
      } ORDER BY company_name ASC`
    )
    .all(...(isPartner ? [partnerScope] : []));

  const partners = isPartner
    ? db
        .prepare(`SELECT id, partner_code, company_name FROM partners WHERE id = ?`)
        .all(partnerScope)
    : db
        .prepare(`SELECT id, partner_code, company_name FROM partners ORDER BY company_name ASC`)
        .all();

  const certificationBodies = db
    .prepare(`SELECT id, code, name, accreditation, standards_supported, base_fee FROM certification_bodies WHERE status = 'Active' ORDER BY name ASC`)
    .all();

  const employees = isPartner
    ? []
    : db
        .prepare(`SELECT id, full_name, role, department FROM users WHERE is_active = 1 AND role != 'partner' ORDER BY full_name ASC`)
        .all();

  const applications = db
    .prepare(
      `SELECT a.id, a.application_no, a.standard, a.client_id, cl.company_name as client_name
       FROM iso_applications a
       JOIN clients cl ON cl.id = a.client_id
       ${isPartner ? 'WHERE a.partner_id = ?' : ''}
       ORDER BY a.id DESC`
    )
    .all(...(isPartner ? [partnerScope] : []));

  const partnerPricing = db
    .prepare(
      `SELECT id, partner_id, standard, base_price, notes
       FROM partner_pricing
       ${isPartner ? 'WHERE partner_id = ?' : ''}
       ORDER BY partner_id ASC, standard ASC`
    )
    .all(...(isPartner ? [partnerScope] : []));

  res.json({ clients, partners, certificationBodies, employees, applications, partnerPricing });
});

// ============================================================================
// 2. CRM & LEADS
// ============================================================================

function normalizeLeadStatus(raw: unknown, fallback: 'Pending' | 'Active' = 'Pending'): 'Pending' | 'Active' {
  if (raw === 'Active' || raw === 'active') return 'Active';
  if (raw === 'Pending' || raw === 'pending') return 'Pending';
  return fallback;
}

function syncLeadFollowUpTask(leadId: number, userId: number): boolean {
  const lead = db.prepare(`SELECT * FROM leads WHERE id = ?`).get(leadId) as Record<string, any> | undefined;
  if (!lead) return false;

  const followUpDate = str(lead.next_follow_up, 20);
  const isClosed = lead.lead_status === 'Active' || lead.stage === 'Won' || lead.stage === 'Lost';
  const existing = db
    .prepare(`SELECT id, status, due_date FROM tasks WHERE module = 'CRM' AND related_id = ? ORDER BY id DESC LIMIT 1`)
    .get(leadId) as { id: number; status: string; due_date: string | null } | undefined;

  if (!followUpDate) {
    if (existing && existing.status === 'Open') {
      db.prepare(`DELETE FROM tasks WHERE id = ?`).run(existing.id);
    }
    return false;
  }

  const title = `Follow-up: ${str(lead.company_name, 140)}`;
  const contactPart = [lead.contact_person, lead.standard, lead.phone || lead.email].filter(Boolean).join(' · ');
  const description = contactPart.slice(0, 400);

  if (existing) {
    const nextStatus = isClosed
      ? 'Completed'
      : existing.due_date !== followUpDate && existing.status === 'Completed'
        ? 'Open'
        : existing.status;
    db.prepare(
      `UPDATE tasks
       SET title = ?, description = ?, assigned_to = ?, partner_id = ?, due_date = ?, status = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      title,
      description,
      intOrNull(lead.assigned_to),
      intOrNull(lead.partner_id),
      followUpDate,
      nextStatus,
      existing.id
    );
    return false;
  }

  if (isClosed) return false;

  db.prepare(
    `INSERT INTO tasks (title, description, module, related_id, assigned_to, partner_id, priority, status, due_date, created_by)
     VALUES (?, ?, 'CRM', ?, ?, ?, 'Medium', 'Open', ?, ?)`
  ).run(
    title,
    description,
    leadId,
    intOrNull(lead.assigned_to),
    intOrNull(lead.partner_id),
    followUpDate,
    userId
  );
  return true;
}

function activateLeadRecords(
  leadId: number,
  userId: number
): { clientId: number; client_code: string; applicationId: number; application_no: string; createdClient: boolean; createdApplication: boolean } {
  const lead = db.prepare(`SELECT * FROM leads WHERE id = ?`).get(leadId) as Record<string, any> | undefined;
  if (!lead) {
    throw new Error('Lead not found');
  }

  let clientId = intOrNull(lead.converted_client_id);
  let clientCode = '';
  let createdClient = false;

  if (clientId) {
    const existingClient = db
      .prepare(`SELECT id, client_code FROM clients WHERE id = ?`)
      .get(clientId) as { id: number; client_code: string } | undefined;
    if (existingClient) {
      clientCode = existingClient.client_code;
    } else {
      clientId = null;
    }
  }

  if (!clientId) {
    clientCode = nextSequence('clients', 'CL');
    const sourceVal = lead.partner_id ? 'Through partner' : lead.source || 'Through inbound';
    const clientRes = db
      .prepare(
        `INSERT INTO clients (client_code, company_name, contact_person, email, phone, country, source, partner_id, account_manager_id, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'Active', ?)`
      )
      .run(
        clientCode,
        lead.company_name,
        lead.contact_person,
        lead.email || '',
        lead.phone || '',
        lead.country || '',
        sourceVal,
        intOrNull(lead.partner_id),
        intOrNull(lead.assigned_to),
        `Auto-created from active lead #${leadId}. ${lead.notes || ''}`.trim()
      );
    clientId = Number(clientRes.lastInsertRowid);
    createdClient = true;
  }

  let applicationId = intOrNull(lead.converted_application_id);
  let applicationNo = '';
  let createdApplication = false;

  if (applicationId) {
    const existingApp = db
      .prepare(`SELECT id, application_no FROM iso_applications WHERE id = ?`)
      .get(applicationId) as { id: number; application_no: string } | undefined;
    if (existingApp) {
      applicationNo = existingApp.application_no;
    } else {
      applicationId = null;
    }
  }

  if (!applicationId) {
    applicationNo = nextSequence('iso_applications', 'APP');
    const standard = str(lead.standard, 100) || 'ISO 9001:2015';
    let feeAmount = Math.max(0, num(lead.estimated_value, 0));
    const partnerId = intOrNull(lead.partner_id);
    if (feeAmount <= 0 && partnerId) {
      const priceRow = db
        .prepare(`SELECT base_price FROM partner_pricing WHERE partner_id = ? AND standard = ?`)
        .get(partnerId, standard) as { base_price: number } | undefined;
      if (priceRow) {
        feeAmount = Math.max(0, num(priceRow.base_price, 0));
      }
    }
    const appRes = db
      .prepare(
        `INSERT INTO iso_applications (application_no, client_id, partner_id, cb_id, assigned_to, standard, audit_type, scope, sites_count, stage, audit_date, target_date, fee_amount, notes)
         VALUES (?, ?, ?, NULL, ?, ?, 'Initial', ?, 1, 'Certificate Issued', NULL, NULL, ?, ?)`
      )
      .run(
        applicationNo,
        clientId,
        partnerId,
        intOrNull(lead.assigned_to),
        standard,
        `${standard} Certification`,
        feeAmount,
        `Auto-created from active lead #${leadId}. ${lead.notes || ''}`.trim()
      );
    applicationId = Number(appRes.lastInsertRowid);
    createdApplication = true;
  }

  db.prepare(
    `UPDATE leads
     SET lead_status = 'Active',
         stage = 'Won',
         converted_client_id = ?,
         converted_application_id = ?,
         updated_at = datetime('now')
     WHERE id = ?`
  ).run(clientId, applicationId, leadId);

  syncLeadFollowUpTask(leadId, userId);

  if (createdClient || createdApplication) {
    logAudit(userId, 'ACTIVATE', 'leads', leadId, `Linked client ${clientCode} and application ${applicationNo}`);
    pushNotification(
      'Lead activated — Client & Application created',
      `${lead.company_name} is now active (${clientCode} · ${applicationNo})`,
      'CRM',
      null,
      intOrNull(lead.partner_id)
    );
  }

  return { clientId, client_code: clientCode, applicationId, application_no: applicationNo, createdClient, createdApplication };
}

erpRouter.get('/leads', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const search = str(req.query.search, 120).toLowerCase();
  const stage = str(req.query.stage, 40);
  const leadStatus = str(req.query.lead_status, 20);

  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('l.partner_id = ?');
    args.push(partnerScope);
  }
  if (stage && stage !== 'All') {
    clauses.push('l.stage = ?');
    args.push(stage);
  }
  if (leadStatus && leadStatus !== 'All') {
    clauses.push('l.lead_status = ?');
    args.push(leadStatus);
  }
  if (search) {
    clauses.push('(LOWER(l.company_name) LIKE ? OR LOWER(l.contact_person) LIKE ? OR LOWER(l.email) LIKE ? OR LOWER(l.standard) LIKE ? OR LOWER(COALESCE(cl.client_code, "")) LIKE ? OR LOWER(COALESCE(a.application_no, "")) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like, like, like);
  }

  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT l.*,
              p.company_name as partner_name,
              u.full_name as assigned_name,
              cl.client_code as converted_client_code,
              a.application_no as converted_application_no
       FROM leads l
       LEFT JOIN partners p ON p.id = l.partner_id
       LEFT JOIN users u ON u.id = l.assigned_to
       LEFT JOIN clients cl ON cl.id = l.converted_client_id
       LEFT JOIN iso_applications a ON a.id = l.converted_application_id
       ${where}
       ORDER BY l.id DESC`
    )
    .all(...args);
  res.json({ data: rows });
});

erpRouter.post('/leads', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const companyName = str(req.body?.company_name, 160);
  const contactPerson = str(req.body?.contact_person, 120);
  if (!companyName || !contactPerson) {
    res.status(400).json({ error: 'Company name and contact person are required.' });
    return;
  }
  try {
    const requestedSource = str(req.body?.source, 80) || (isPartnerUser(req.user!) ? 'Through partner' : 'Through inbound');
    const source = isPartnerUser(req.user!) ? 'Through partner' : requestedSource;
    const partnerId = source === 'Through partner' ? resolvePartnerIdForWrite(req, req.body?.partner_id) : null;
    const assignedTo = isPartnerUser(req.user!) ? null : intOrNull(req.body?.assigned_to);
    const requestedStage = str(req.body?.stage, 40) || 'New';
    const leadStatus = requestedStage === 'Won' ? 'Active' : normalizeLeadStatus(req.body?.lead_status, 'Pending');
    const stage = leadStatus === 'Active' ? 'Won' : requestedStage;
    const standard = str(req.body?.standard, 100) || 'ISO 9001:2015';
    let estimatedValue = Math.max(0, num(req.body?.estimated_value, 0));
    if (estimatedValue <= 0 && partnerId) {
      const priceRow = db
        .prepare(`SELECT base_price FROM partner_pricing WHERE partner_id = ? AND standard = ?`)
        .get(partnerId, standard) as { base_price: number } | undefined;
      if (priceRow) {
        estimatedValue = Math.max(0, num(priceRow.base_price, 0));
      }
    }

    let id = 0;
    let activation: ReturnType<typeof activateLeadRecords> | null = null;
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = db
        .prepare(
          `INSERT INTO leads (company_name, contact_person, email, phone, country, source, standard, estimated_value, stage, lead_status, partner_id, assigned_to, next_follow_up, notes, created_by)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          companyName,
          contactPerson,
          str(req.body?.email, 160),
          str(req.body?.phone, 60),
          str(req.body?.country, 80),
          source,
          standard,
          estimatedValue,
          stage,
          leadStatus,
          partnerId,
          assignedTo,
          str(req.body?.next_follow_up, 20) || null,
          str(req.body?.notes, 1000),
          req.user!.id
        );
      id = Number(result.lastInsertRowid);
      const followUpCreated = syncLeadFollowUpTask(id, req.user!.id);
      if (leadStatus === 'Active') {
        activation = activateLeadRecords(id, req.user!.id);
      }
      db.exec('COMMIT');
      logAudit(req.user!.id, 'CREATE', 'leads', id, companyName);
      if (!activation) {
        pushNotification('New lead added', `${companyName} (${standard})`, 'CRM', null, partnerId);
      }
      res.status(201).json({
        id,
        followUpCreated,
        activated: Boolean(activation),
        ...(activation
          ? {
              clientId: activation.clientId,
              client_code: activation.client_code,
              applicationId: activation.applicationId,
              application_no: activation.application_no,
            }
          : {}),
      });
      return;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/leads/:id', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid lead ID' });
    return;
  }
  const existing = db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id) as Record<string, unknown> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Lead not found' });
    return;
  }
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && existing.partner_id !== partnerScope) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  try {
    const nextSource = partnerScope !== null ? 'Through partner' : str(req.body?.source ?? existing.source, 80) || 'Through inbound';
    const partnerId =
      partnerScope !== null
        ? partnerScope
        : nextSource === 'Through partner'
          ? intOrNull(req.body?.partner_id ?? existing.partner_id)
          : null;
    const prevLeadStatus = normalizeLeadStatus(existing.lead_status, existing.stage === 'Won' ? 'Active' : 'Pending');
    const requestedStage = str(req.body?.stage ?? existing.stage, 40) || 'New';
    const requestedStatus =
      req.body?.lead_status !== undefined
        ? normalizeLeadStatus(req.body.lead_status, prevLeadStatus)
        : requestedStage === 'Won'
          ? 'Active'
          : prevLeadStatus;
    const nextStage =
      requestedStatus === 'Active'
        ? 'Won'
        : req.body?.lead_status !== undefined && prevLeadStatus === 'Active' && requestedStage === 'Won'
          ? 'Negotiation'
          : requestedStage;

    let activation: ReturnType<typeof activateLeadRecords> | null = null;
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `UPDATE leads SET
          company_name = ?, contact_person = ?, email = ?, phone = ?, country = ?,
          source = ?, standard = ?, estimated_value = ?, stage = ?, lead_status = ?,
          partner_id = ?, assigned_to = ?, next_follow_up = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        str(req.body?.company_name ?? existing.company_name, 160),
        str(req.body?.contact_person ?? existing.contact_person, 120),
        str(req.body?.email ?? existing.email, 160),
        str(req.body?.phone ?? existing.phone, 60),
        str(req.body?.country ?? existing.country, 80),
        nextSource,
        str(req.body?.standard ?? existing.standard, 100),
        Math.max(0, num(req.body?.estimated_value ?? existing.estimated_value, 0)),
        nextStage,
        requestedStatus,
        partnerId,
        partnerScope !== null ? intOrNull(existing.assigned_to) : intOrNull(req.body?.assigned_to ?? existing.assigned_to),
        str(req.body?.next_follow_up ?? existing.next_follow_up, 20) || null,
        str(req.body?.notes ?? existing.notes, 1000),
        id
      );

      if (requestedStatus === 'Active') {
        activation = activateLeadRecords(id, req.user!.id);
      } else {
        syncLeadFollowUpTask(id, req.user!.id);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }

    logAudit(req.user!.id, 'UPDATE', 'leads', id, `${requestedStatus} · ${nextStage}`);
    res.json({
      ok: true,
      activated: Boolean(activation && (activation.createdClient || activation.createdApplication)),
      ...(activation
        ? {
            clientId: activation.clientId,
            client_code: activation.client_code,
            applicationId: activation.applicationId,
            application_no: activation.application_no,
          }
        : {}),
    });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.post('/leads/:id/convert', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) {
    res.status(400).json({ error: 'Invalid lead ID' });
    return;
  }
  const lead = db.prepare(`SELECT * FROM leads WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!lead) {
    res.status(404).json({ error: 'Lead not found' });
    return;
  }
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && lead.partner_id !== partnerScope) {
    res.status(403).json({ error: 'Access denied' });
    return;
  }
  try {
    let activation: ReturnType<typeof activateLeadRecords>;
    db.exec('BEGIN IMMEDIATE');
    try {
      activation = activateLeadRecords(id, req.user!.id);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    res.status(201).json({
      clientId: activation.clientId,
      client_code: activation.client_code,
      applicationId: activation.applicationId,
      application_no: activation.application_no,
    });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/leads/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid lead ID' });
  db.prepare(`DELETE FROM tasks WHERE module = 'CRM' AND related_id = ?`).run(id);
  db.prepare(`DELETE FROM leads WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'leads', id);
  res.json({ ok: true });
});

// ============================================================================
// 3. CLIENT MANAGEMENT
// ============================================================================

erpRouter.get('/clients', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const search = str(req.query.search, 120).toLowerCase();
  const status = str(req.query.status, 30);

  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('c.partner_id = ?');
    args.push(partnerScope);
  }
  if (status && status !== 'All') {
    clauses.push('c.status = ?');
    args.push(status);
  }
  if (search) {
    clauses.push('(LOWER(c.company_name) LIKE ? OR LOWER(c.client_code) LIKE ? OR LOWER(c.contact_person) LIKE ? OR LOWER(c.country) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT c.*, p.company_name as partner_name, u.full_name as manager_name,
              (SELECT COUNT(*) FROM iso_applications a WHERE a.client_id = c.id) as applications_count,
              (SELECT COUNT(*) FROM certificates ct WHERE ct.client_id = c.id) as certificates_count
       FROM clients c
       LEFT JOIN partners p ON p.id = c.partner_id
       LEFT JOIN users u ON u.id = c.account_manager_id
       ${where}
       ORDER BY c.id DESC`
    )
    .all(...args);
  res.json({ data: rows });
});

erpRouter.post('/clients', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const companyName = str(req.body?.company_name, 160);
  const contactPerson = str(req.body?.contact_person, 120);
  if (!companyName || !contactPerson) {
    res.status(400).json({ error: 'Company name and contact person are required.' });
    return;
  }
  try {
    const code = str(req.body?.client_code, 40) || nextSequence('clients', 'CL');
    const source = isPartnerUser(req.user!) ? 'Through partner' : str(req.body?.source, 80) || 'Through inbound';
    const partnerId = source === 'Through partner' ? resolvePartnerIdForWrite(req, req.body?.partner_id) : null;
    const result = db
      .prepare(
        `INSERT INTO clients (client_code, company_name, industry, contact_person, email, phone, address, city, country, employee_count, tax_id, source, partner_id, account_manager_id, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        companyName,
        str(req.body?.industry, 100),
        contactPerson,
        str(req.body?.email, 160),
        str(req.body?.phone, 60),
        str(req.body?.address, 240),
        str(req.body?.city, 80),
        str(req.body?.country, 80),
        Math.max(1, Math.round(num(req.body?.employee_count, 1))),
        str(req.body?.tax_id, 60),
        source,
        partnerId,
        isPartnerUser(req.user!) ? null : intOrNull(req.body?.account_manager_id),
        str(req.body?.status, 30) || 'Active',
        str(req.body?.notes, 1000)
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'clients', id, `${code} · ${companyName}`);
    res.status(201).json({ id, client_code: code });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/clients/:id', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid client ID' });
  const existing = db.prepare(`SELECT * FROM clients WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Client not found' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && existing.partner_id !== partnerScope) {
    return void res.status(403).json({ error: 'Access denied' });
  }
  try {
    const nextSource = partnerScope !== null ? 'Through partner' : str(req.body?.source ?? existing.source, 80) || 'Through inbound';
    const nextPartnerId =
      partnerScope !== null
        ? partnerScope
        : nextSource === 'Through partner'
          ? intOrNull(req.body?.partner_id ?? existing.partner_id)
          : null;
    db.prepare(
      `UPDATE clients SET
        company_name = ?, industry = ?, contact_person = ?, email = ?, phone = ?,
        address = ?, city = ?, country = ?, employee_count = ?, tax_id = ?, source = ?,
        partner_id = ?, account_manager_id = ?, status = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      str(req.body?.company_name ?? existing.company_name, 160),
      str(req.body?.industry ?? existing.industry, 100),
      str(req.body?.contact_person ?? existing.contact_person, 120),
      str(req.body?.email ?? existing.email, 160),
      str(req.body?.phone ?? existing.phone, 60),
      str(req.body?.address ?? existing.address, 240),
      str(req.body?.city ?? existing.city, 80),
      str(req.body?.country ?? existing.country, 80),
      Math.max(1, Math.round(num(req.body?.employee_count ?? existing.employee_count, 1))),
      str(req.body?.tax_id ?? existing.tax_id, 60),
      nextSource,
      nextPartnerId,
      partnerScope !== null ? existing.account_manager_id : intOrNull(req.body?.account_manager_id ?? existing.account_manager_id),
      str(req.body?.status ?? existing.status, 30),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'clients', id);
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/clients/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid client ID' });
  db.prepare(`DELETE FROM clients WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'clients', id);
  res.json({ ok: true });
});

// ============================================================================
// 4. PARTNER MANAGEMENT
// ============================================================================

function replacePartnerPricing(partnerId: number, rawPrices: unknown): void {
  if (!Array.isArray(rawPrices)) return;
  const deduped = new Map<string, { standard: string; base_price: number; notes: string }>();
  for (const item of rawPrices.slice(0, 50)) {
    const standard = str((item as any)?.standard, 100);
    if (!standard) continue;
    const basePrice = Math.max(0, Math.round(num((item as any)?.base_price, 0) * 100) / 100);
    const notes = str((item as any)?.notes, 240);
    deduped.set(standard, { standard, base_price: basePrice, notes });
  }
  db.prepare(`DELETE FROM partner_pricing WHERE partner_id = ?`).run(partnerId);
  const insert = db.prepare(
    `INSERT INTO partner_pricing (partner_id, standard, base_price, notes, updated_at)
     VALUES (?, ?, ?, ?, datetime('now'))`
  );
  for (const row of deduped.values()) {
    insert.run(partnerId, row.standard, row.base_price, row.notes);
  }
}

erpRouter.get('/partners', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const search = str(req.query.search, 120).toLowerCase();
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('p.id = ?');
    args.push(partnerScope);
  }
  if (search) {
    clauses.push('(LOWER(p.company_name) LIKE ? OR LOWER(p.partner_code) LIKE ? OR LOWER(p.contact_person) LIKE ? OR LOWER(p.country) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT p.*,
              (SELECT COUNT(*) FROM clients c WHERE c.partner_id = p.id) as clients_count,
              (SELECT COUNT(*) FROM iso_applications a WHERE a.partner_id = p.id) as applications_count,
              (SELECT COUNT(*) FROM certificates ct WHERE ct.partner_id = p.id) as certificates_count
       FROM partners p
       ${where}
       ORDER BY p.id DESC`
    )
    .all(...args) as Array<Record<string, any>>;

  const priceStmt = db.prepare(
    `SELECT id, partner_id, standard, base_price, notes, updated_at
     FROM partner_pricing
     WHERE partner_id = ?
     ORDER BY standard ASC`
  );
  const enriched = rows.map((row) => {
    const prices = priceStmt.all(row.id);
    return { ...row, pricing_count: prices.length, standard_prices: prices };
  });
  res.json({ data: enriched });
});

erpRouter.post('/partners', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const companyName = str(req.body?.company_name, 160);
  const contactPerson = str(req.body?.contact_person, 120);
  const email = str(req.body?.email, 160).toLowerCase();
  if (!companyName || !contactPerson || !isValidEmail(email)) {
    res.status(400).json({ error: 'Company name, contact person, and valid email are required.' });
    return;
  }
  try {
    const code = str(req.body?.partner_code, 40) || nextSequence('partners', 'PRT');
    let id = 0;
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = db
        .prepare(
          `INSERT INTO partners (partner_code, company_name, contact_person, email, phone, country, city, commission_rate, tier, status, notes)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          code,
          companyName,
          contactPerson,
          email,
          str(req.body?.phone, 60),
          str(req.body?.country, 80),
          str(req.body?.city, 80),
          Math.min(100, Math.max(0, num(req.body?.commission_rate, 0))),
          str(req.body?.tier, 30) || 'Standard',
          str(req.body?.status, 30) || 'Active',
          str(req.body?.notes, 1000)
        );
      id = Number(result.lastInsertRowid);
      if (Array.isArray(req.body?.standard_prices)) {
        replacePartnerPricing(id, req.body.standard_prices);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    logAudit(req.user!.id, 'CREATE', 'partners', id, `${code} · ${companyName}`);
    res.status(201).json({ id, partner_code: code });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/partners/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid partner ID' });
  const existing = db.prepare(`SELECT * FROM partners WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Partner not found' });
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      db.prepare(
        `UPDATE partners SET
          company_name = ?, contact_person = ?, email = ?, phone = ?, country = ?, city = ?,
          commission_rate = ?, tier = ?, status = ?, notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      ).run(
        str(req.body?.company_name ?? existing.company_name, 160),
        str(req.body?.contact_person ?? existing.contact_person, 120),
        str(req.body?.email ?? existing.email, 160).toLowerCase(),
        str(req.body?.phone ?? existing.phone, 60),
        str(req.body?.country ?? existing.country, 80),
        str(req.body?.city ?? existing.city, 80),
        Math.min(100, Math.max(0, num(req.body?.commission_rate ?? existing.commission_rate, 0))),
        str(req.body?.tier ?? existing.tier, 30),
        str(req.body?.status ?? existing.status, 30),
        str(req.body?.notes ?? existing.notes, 1000),
        id
      );
      if (Array.isArray(req.body?.standard_prices)) {
        replacePartnerPricing(id, req.body.standard_prices);
      }
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    logAudit(req.user!.id, 'UPDATE', 'partners', id);
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.get('/partners/:id/pricing', requireAuth, (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid partner ID' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && partnerScope !== id) {
    return void res.status(403).json({ error: 'Access denied' });
  }
  const rows = db
    .prepare(
      `SELECT id, partner_id, standard, base_price, notes, updated_at
       FROM partner_pricing
       WHERE partner_id = ?
       ORDER BY standard ASC`
    )
    .all(id);
  res.json({ data: rows });
});

erpRouter.put('/partners/:id/pricing', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid partner ID' });
  const existing = db.prepare(`SELECT id, company_name FROM partners WHERE id = ?`).get(id) as
    | { id: number; company_name: string }
    | undefined;
  if (!existing) return void res.status(404).json({ error: 'Partner not found' });
  if (!Array.isArray(req.body?.standard_prices)) {
    return void res.status(400).json({ error: 'Provide a standard_prices array.' });
  }
  try {
    db.exec('BEGIN IMMEDIATE');
    try {
      replacePartnerPricing(id, req.body.standard_prices);
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
    logAudit(req.user!.id, 'UPDATE_PRICING', 'partners', id, existing.company_name);
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/partners/:id', requireAuth, requireRoles('admin'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid partner ID' });
  db.prepare(`DELETE FROM partners WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'partners', id);
  res.json({ ok: true });
});

// ============================================================================
// 5. CERTIFICATION BODIES
// ============================================================================

erpRouter.get('/certification-bodies', requireAuth, (_req, res) => {
  const rows = db
    .prepare(
      `SELECT cb.*,
              (SELECT COUNT(*) FROM iso_applications a WHERE a.cb_id = cb.id) as applications_count,
              (SELECT COUNT(*) FROM certificates ct WHERE ct.cb_id = cb.id) as certificates_count
       FROM certification_bodies cb
       ORDER BY cb.name ASC`
    )
    .all();
  res.json({ data: rows });
});

erpRouter.post('/certification-bodies', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const name = str(req.body?.name, 160);
  if (!name) return void res.status(400).json({ error: 'Certification body name is required.' });
  try {
    const code = str(req.body?.code, 40) || nextSequence('certification_bodies', 'CB');
    const result = db
      .prepare(
        `INSERT INTO certification_bodies (code, name, accreditation, country, contact_person, email, phone, website, standards_supported, base_fee, turnaround_days, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        code,
        name,
        str(req.body?.accreditation, 120),
        str(req.body?.country, 80),
        str(req.body?.contact_person, 120),
        str(req.body?.email, 160),
        str(req.body?.phone, 60),
        str(req.body?.website, 200),
        str(req.body?.standards_supported, 400) || 'ISO 9001:2015',
        Math.max(0, num(req.body?.base_fee, 0)),
        Math.max(1, Math.round(num(req.body?.turnaround_days, 14))),
        str(req.body?.status, 30) || 'Active',
        str(req.body?.notes, 1000)
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'certification_bodies', id, `${code} · ${name}`);
    res.status(201).json({ id, code });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/certification-bodies/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid certification body ID' });
  const existing = db.prepare(`SELECT * FROM certification_bodies WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Certification body not found' });
  try {
    db.prepare(
      `UPDATE certification_bodies SET
        name = ?, accreditation = ?, country = ?, contact_person = ?, email = ?, phone = ?,
        website = ?, standards_supported = ?, base_fee = ?, turnaround_days = ?, status = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      str(req.body?.name ?? existing.name, 160),
      str(req.body?.accreditation ?? existing.accreditation, 120),
      str(req.body?.country ?? existing.country, 80),
      str(req.body?.contact_person ?? existing.contact_person, 120),
      str(req.body?.email ?? existing.email, 160),
      str(req.body?.phone ?? existing.phone, 60),
      str(req.body?.website ?? existing.website, 200),
      str(req.body?.standards_supported ?? existing.standards_supported, 400),
      Math.max(0, num(req.body?.base_fee ?? existing.base_fee, 0)),
      Math.max(1, Math.round(num(req.body?.turnaround_days ?? existing.turnaround_days, 14))),
      str(req.body?.status ?? existing.status, 30),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'certification_bodies', id);
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/certification-bodies/:id', requireAuth, requireRoles('admin'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  db.prepare(`DELETE FROM certification_bodies WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'certification_bodies', id);
  res.json({ ok: true });
});

// ============================================================================
// 6. ISO APPLICATIONS
// ============================================================================

erpRouter.get('/applications', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const stage = str(req.query.stage, 60);
  const search = str(req.query.search, 120).toLowerCase();

  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('a.partner_id = ?');
    args.push(partnerScope);
  }
  if (stage && stage !== 'All') {
    clauses.push('a.stage = ?');
    args.push(stage);
  }
  if (search) {
    clauses.push('(LOWER(a.application_no) LIKE ? OR LOWER(cl.company_name) LIKE ? OR LOWER(a.standard) LIKE ? OR LOWER(a.scope) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT a.*, cl.company_name as client_name, p.company_name as partner_name,
              cb.name as cb_name, u.full_name as assigned_name
       FROM iso_applications a
       JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN partners p ON p.id = a.partner_id
       LEFT JOIN certification_bodies cb ON cb.id = a.cb_id
       LEFT JOIN users u ON u.id = a.assigned_to
       ${where}
       ORDER BY a.id DESC`
    )
    .all(...args);
  res.json({ data: rows });
});

erpRouter.post('/applications', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const clientId = intOrNull(req.body?.client_id);
  const standard = str(req.body?.standard, 100);
  const scope = str(req.body?.scope, 600) || (standard ? `${standard} Certification` : '');
  if (!clientId || !standard) {
    res.status(400).json({ error: 'Client and ISO standard are required.' });
    return;
  }
  const client = db.prepare(`SELECT id, partner_id, company_name FROM clients WHERE id = ?`).get(clientId) as
    | { id: number; partner_id: number | null; company_name: string }
    | undefined;
  if (!client) return void res.status(404).json({ error: 'Client not found' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && client.partner_id !== partnerScope) {
    return void res.status(403).json({ error: 'Cannot create application for another partner’s client.' });
  }
  try {
    const appNo = nextSequence('iso_applications', 'APP');
    const partnerId = partnerScope !== null ? partnerScope : client.partner_id ?? intOrNull(req.body?.partner_id);
    const result = db
      .prepare(
        `INSERT INTO iso_applications (application_no, client_id, partner_id, cb_id, assigned_to, standard, audit_type, scope, sites_count, stage, audit_date, target_date, fee_amount, notes)
         VALUES (?, ?, ?, ?, ?, ?, 'Initial', ?, 1, 'Certificate Issued', NULL, NULL, ?, ?)`
      )
      .run(
        appNo,
        clientId,
        partnerId,
        intOrNull(req.body?.cb_id),
        isPartnerUser(req.user!) ? null : intOrNull(req.body?.assigned_to),
        standard,
        scope,
        Math.max(0, num(req.body?.fee_amount, 0)),
        str(req.body?.notes, 1000)
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'iso_applications', id, `${appNo} · ${standard}`);
    pushNotification('Certificate issued application added', `${appNo} for ${client.company_name} (${standard})`, 'Applications', null, partnerId);
    res.status(201).json({ id, application_no: appNo });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/applications/:id', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid application ID' });
  const existing = db.prepare(`SELECT * FROM iso_applications WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Application not found' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && existing.partner_id !== partnerScope) {
    return void res.status(403).json({ error: 'Access denied' });
  }
  try {
    const nextStd = str(req.body?.standard ?? existing.standard, 100);
    const nextScope = str(req.body?.scope ?? existing.scope, 600) || `${nextStd} Certification`;
    db.prepare(
      `UPDATE iso_applications SET
        cb_id = ?, standard = ?, scope = ?, stage = 'Certificate Issued', fee_amount = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      intOrNull(req.body?.cb_id ?? existing.cb_id),
      nextStd,
      nextScope,
      Math.max(0, num(req.body?.fee_amount ?? existing.fee_amount, 0)),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'iso_applications', id, 'Certificate Issued');
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/applications/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  db.prepare(`DELETE FROM iso_applications WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'iso_applications', id);
  res.json({ ok: true });
});

// ============================================================================
// 7. DOCUMENT MANAGEMENT (Real local disk storage, free, path-confined)
// ============================================================================

erpRouter.get('/documents', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const category = str(req.query.category, 60);
  const search = str(req.query.search, 120).toLowerCase();

  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('d.partner_id = ?');
    args.push(partnerScope);
  }
  if (category && category !== 'All') {
    clauses.push('d.category = ?');
    args.push(category);
  }
  if (search) {
    clauses.push('(LOWER(d.title) LIKE ? OR LOWER(d.original_filename) LIKE ? OR LOWER(COALESCE(cl.company_name, "")) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT d.id, d.title, d.category, d.client_id, d.application_id, d.partner_id,
              d.original_filename, d.mime_type, d.file_size, d.status, d.notes, d.created_at, d.updated_at,
              cl.company_name as client_name, a.application_no, u.full_name as uploaded_by_name
       FROM documents d
       LEFT JOIN clients cl ON cl.id = d.client_id
       LEFT JOIN iso_applications a ON a.id = d.application_id
       LEFT JOIN users u ON u.id = d.uploaded_by
       ${where}
       ORDER BY d.id DESC`
    )
    .all(...args);
  res.json({ data: rows });
});

erpRouter.post('/documents', requireAuth, requireRoles('admin', 'manager', 'employee', 'partner'), (req, res) => {
  const title = str(req.body?.title, 180);
  if (!title) return void res.status(400).json({ error: 'Document title is required.' });

  const partnerScope = getPartnerScopeId(req.user!);
  const clientId = intOrNull(req.body?.client_id);
  const applicationId = intOrNull(req.body?.application_id);
  let partnerId = resolvePartnerIdForWrite(req, req.body?.partner_id);

  if (clientId) {
    const client = db.prepare(`SELECT partner_id FROM clients WHERE id = ?`).get(clientId) as
      | { partner_id: number | null }
      | undefined;
    if (!client) return void res.status(404).json({ error: 'Client not found' });
    if (partnerScope !== null && client.partner_id !== partnerScope) {
      return void res.status(403).json({ error: 'Access denied' });
    }
    if (partnerId === null) partnerId = client.partner_id;
  }

  if (applicationId) {
    const appRow = db.prepare(`SELECT partner_id FROM iso_applications WHERE id = ?`).get(applicationId) as
      | { partner_id: number | null }
      | undefined;
    if (!appRow) return void res.status(404).json({ error: 'Linked application not found' });
    if (partnerScope !== null && appRow.partner_id !== partnerScope) {
      return void res.status(403).json({ error: 'Access denied' });
    }
  }

  let storedFilename = '';
  let originalFilename = '';
  let mimeType = '';
  let fileSize = 0;

  if (req.body?.file_base64 && typeof req.body.file_base64 === 'string') {
    const rawMime = str(req.body?.mime_type, 120) || 'application/octet-stream';
    if (!ALLOWED_MIME_TYPES.has(rawMime)) {
      res.status(400).json({ error: 'Unsupported file type. Upload PDF, Word, Excel, CSV, TXT, PNG, JPG, or WEBP.' });
      return;
    }
    const base64Data = req.body.file_base64.includes(',')
      ? req.body.file_base64.split(',').pop() || ''
      : req.body.file_base64;
    const buffer = Buffer.from(base64Data, 'base64');
    if (buffer.length > MAX_UPLOAD_BYTES) {
      res.status(400).json({ error: 'File exceeds the 5 MB free-tier local upload limit.' });
      return;
    }
    originalFilename = str(req.body?.original_filename, 180).replace(/[^a-zA-Z0-9._ -]/g, '_') || 'document';
    const ext = path.extname(originalFilename).toLowerCase().replace(/[^a-z0-9.]/g, '').slice(0, 10);
    storedFilename = `${crypto.randomUUID()}${ext}`;
    const targetPath = path.resolve(UPLOAD_DIR, storedFilename);
    if (!targetPath.startsWith(UPLOAD_DIR + path.sep)) {
      res.status(400).json({ error: 'Invalid file destination.' });
      return;
    }
    fs.writeFileSync(targetPath, buffer);
    mimeType = rawMime;
    fileSize = buffer.length;
  }

  try {
    const result = db
      .prepare(
        `INSERT INTO documents (title, category, client_id, application_id, partner_id, original_filename, stored_filename, mime_type, file_size, status, notes, uploaded_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title,
        str(req.body?.category, 60) || 'Application Form',
        clientId,
        intOrNull(req.body?.application_id),
        partnerId,
        originalFilename,
        storedFilename,
        mimeType,
        fileSize,
        str(req.body?.status, 40) || 'Pending Review',
        str(req.body?.notes, 1000),
        req.user!.id
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'documents', id, title);
    res.status(201).json({ id });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.get('/documents/:id/download', requireAuth, (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid document ID' });
  const doc = db
    .prepare(`SELECT * FROM documents WHERE id = ?`)
    .get(id) as Record<string, any> | undefined;
  if (!doc) return void res.status(404).json({ error: 'Document not found' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && doc.partner_id !== partnerScope) {
    return void res.status(403).json({ error: 'Access denied' });
  }
  if (!doc.stored_filename) {
    return void res.status(404).json({ error: 'No binary file attached to this record' });
  }
  const resolved = path.resolve(UPLOAD_DIR, String(doc.stored_filename));
  if (!resolved.startsWith(UPLOAD_DIR + path.sep) || !fs.existsSync(resolved)) {
    return void res.status(404).json({ error: 'Stored file not found on disk' });
  }
  const safeName = String(doc.original_filename || 'document').replace(/[^a-zA-Z0-9._ -]/g, '_');
  res.setHeader('Content-Type', doc.mime_type || 'application/octet-stream');
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
  fs.createReadStream(resolved).pipe(res);
});

erpRouter.put('/documents/:id', requireAuth, requireRoles('admin', 'manager', 'employee'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid document ID' });
  const existing = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Document not found' });
  try {
    db.prepare(
      `UPDATE documents SET title = ?, category = ?, status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`
    ).run(
      str(req.body?.title ?? existing.title, 180),
      str(req.body?.category ?? existing.category, 60),
      str(req.body?.status ?? existing.status, 40),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'documents', id, str(req.body?.status ?? existing.status, 40));
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/documents/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  const doc = db.prepare(`SELECT stored_filename FROM documents WHERE id = ?`).get(id) as
    | { stored_filename: string }
    | undefined;
  if (doc?.stored_filename) {
    const resolved = path.resolve(UPLOAD_DIR, doc.stored_filename);
    if (resolved.startsWith(UPLOAD_DIR + path.sep) && fs.existsSync(resolved)) {
      fs.unlinkSync(resolved);
    }
  }
  db.prepare(`DELETE FROM documents WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'documents', id);
  res.json({ ok: true });
});

// ============================================================================
// 8. QUOTATIONS (With line items & atomic convert-to-invoice)
// ============================================================================

erpRouter.get('/quotations', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const status = str(req.query.status, 30);
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('q.partner_id = ?');
    args.push(partnerScope);
  }
  if (status && status !== 'All') {
    clauses.push('q.status = ?');
    args.push(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT q.*, cl.company_name as client_name, p.company_name as partner_name
       FROM quotations q
       JOIN clients cl ON cl.id = q.client_id
       LEFT JOIN partners p ON p.id = q.partner_id
       ${where}
       ORDER BY q.id DESC`
    )
    .all(...args) as Array<Record<string, any>>;

  const itemStmt = db.prepare(`SELECT * FROM quotation_items WHERE quotation_id = ? ORDER BY id ASC`);
  const enriched = rows.map((row) => ({ ...row, items: itemStmt.all(row.id) }));
  res.json({ data: enriched });
});

erpRouter.post('/quotations', requireAuth, requireRoles('admin', 'manager', 'accountant', 'partner'), (req, res) => {
  const clientId = intOrNull(req.body?.client_id);
  const rawItems = Array.isArray(req.body?.items) ? req.body.items : [];
  if (!clientId || rawItems.length === 0) {
    res.status(400).json({ error: 'Client and at least one quotation line item are required.' });
    return;
  }
  const client = db.prepare(`SELECT id, partner_id FROM clients WHERE id = ?`).get(clientId) as
    | { id: number; partner_id: number | null }
    | undefined;
  if (!client) return void res.status(404).json({ error: 'Client not found' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && client.partner_id !== partnerScope) {
    return void res.status(403).json({ error: 'Access denied' });
  }

  const settings = db.prepare(`SELECT quote_prefix, currency, default_tax_rate FROM settings WHERE id = 1`).get() as {
    quote_prefix: string;
    currency: string;
    default_tax_rate: number;
  };
  const taxRate = Math.min(100, Math.max(0, num(req.body?.tax_rate, settings?.default_tax_rate ?? 0)));
  const discount = Math.max(0, num(req.body?.discount_amount, 0));

  const cleanItems = rawItems
    .slice(0, 50)
    .map((item: any) => {
      const description = str(item?.description, 240);
      const quantity = Math.max(0.01, num(item?.quantity, 1));
      const unitPrice = Math.max(0, num(item?.unit_price, 0));
      return {
        description,
        quantity,
        unit_price: unitPrice,
        line_total: Math.round(quantity * unitPrice * 100) / 100,
      };
    })
    .filter((i: { description: string }) => i.description.length > 0);

  if (cleanItems.length === 0) {
    res.status(400).json({ error: 'Line items must include a description.' });
    return;
  }

  const subtotal = Math.round(cleanItems.reduce((s: number, i: { line_total: number }) => s + i.line_total, 0) * 100) / 100;
  const taxable = Math.max(0, subtotal - discount);
  const taxAmount = Math.round(((taxable * taxRate) / 100) * 100) / 100;
  const totalAmount = Math.round((taxable + taxAmount) * 100) / 100;

  try {
    const quoteNo = nextSequence('quotations', settings?.quote_prefix || 'SICS-QT');
    const today = new Date().toISOString().slice(0, 10);
    const validUntil =
      str(req.body?.valid_until, 20) || new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
    const partnerId = partnerScope !== null ? partnerScope : client.partner_id;

    db.exec('BEGIN IMMEDIATE');
    const qRes = db
      .prepare(
        `INSERT INTO quotations (quote_no, client_id, partner_id, application_id, issue_date, valid_until, currency, subtotal, tax_rate, tax_amount, discount_amount, total_amount, status, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        quoteNo,
        clientId,
        partnerId,
        intOrNull(req.body?.application_id),
        str(req.body?.issue_date, 20) || today,
        validUntil,
        str(req.body?.currency, 10) || settings?.currency || 'INR',
        subtotal,
        taxRate,
        taxAmount,
        discount,
        totalAmount,
        str(req.body?.status, 30) || 'Draft',
        str(req.body?.notes, 1000),
        req.user!.id
      );
    const quotationId = Number(qRes.lastInsertRowid);
    const itemInsert = db.prepare(
      `INSERT INTO quotation_items (quotation_id, description, quantity, unit_price, line_total) VALUES (?, ?, ?, ?, ?)`
    );
    for (const item of cleanItems) {
      itemInsert.run(quotationId, item.description, item.quantity, item.unit_price, item.line_total);
    }
    db.exec('COMMIT');
    logAudit(req.user!.id, 'CREATE', 'quotations', quotationId, quoteNo);
    res.status(201).json({ id: quotationId, quote_no: quoteNo });
  } catch (err) {
    db.exec('ROLLBACK');
    handleSqliteError(res, err);
  }
});

erpRouter.put('/quotations/:id', requireAuth, requireRoles('admin', 'manager', 'accountant'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid quotation ID' });
  const existing = db.prepare(`SELECT * FROM quotations WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Quotation not found' });
  try {
    db.prepare(`UPDATE quotations SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
      str(req.body?.status ?? existing.status, 30),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'quotations', id, str(req.body?.status ?? existing.status, 30));
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.post('/quotations/:id/convert', requireAuth, requireRoles('admin', 'manager', 'accountant'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid quotation ID' });
  const quote = db.prepare(`SELECT * FROM quotations WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!quote) return void res.status(404).json({ error: 'Quotation not found' });
  if (quote.status === 'Converted') {
    return void res.status(409).json({ error: 'Quotation has already been converted to an invoice.' });
  }

  const settings = db.prepare(`SELECT invoice_prefix FROM settings WHERE id = 1`).get() as { invoice_prefix: string };
  try {
    db.exec('BEGIN IMMEDIATE');
    const invoiceNo = nextSequence('invoices', settings?.invoice_prefix || 'SICS-INV');
    const today = new Date().toISOString().slice(0, 10);
    const dueDate = new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);
    const invRes = db
      .prepare(
        `INSERT INTO invoices (invoice_no, client_id, partner_id, quotation_id, application_id, issue_date, due_date, currency, subtotal, tax_rate, tax_amount, total_amount, paid_amount, status, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Unpaid', ?, ?)`
      )
      .run(
        invoiceNo,
        quote.client_id,
        quote.partner_id,
        quote.id,
        quote.application_id,
        today,
        dueDate,
        quote.currency,
        quote.subtotal - quote.discount_amount,
        quote.tax_rate,
        quote.tax_amount,
        quote.total_amount,
        `Converted from ${quote.quote_no}. ${quote.notes || ''}`.trim(),
        req.user!.id
      );
    const invoiceId = Number(invRes.lastInsertRowid);
    db.prepare(`UPDATE quotations SET status = 'Converted', updated_at = datetime('now') WHERE id = ?`).run(id);
    db.exec('COMMIT');
    logAudit(req.user!.id, 'CONVERT', 'quotations', id, `Converted to invoice ${invoiceNo}`);
    pushNotification('Invoice generated', `${invoiceNo} created from ${quote.quote_no}`, 'Finance', null, quote.partner_id);
    res.status(201).json({ invoiceId, invoice_no: invoiceNo });
  } catch (err) {
    db.exec('ROLLBACK');
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/quotations/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  db.prepare(`DELETE FROM quotations WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'quotations', id);
  res.json({ ok: true });
});

// ============================================================================
// 9. ACCOUNTS & FINANCE (Invoices + Payments)
// ============================================================================

erpRouter.get('/invoices', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const status = str(req.query.status, 30);
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('i.partner_id = ?');
    args.push(partnerScope);
  }
  if (status && status !== 'All') {
    clauses.push('i.status = ?');
    args.push(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT i.*, cl.company_name as client_name, p.company_name as partner_name
       FROM invoices i
       JOIN clients cl ON cl.id = i.client_id
       LEFT JOIN partners p ON p.id = i.partner_id
       ${where}
       ORDER BY i.id DESC`
    )
    .all(...args) as Array<Record<string, any>>;

  const payStmt = db.prepare(`SELECT * FROM payments WHERE invoice_id = ? ORDER BY payment_date DESC, id DESC`);
  const enriched = rows.map((row) => ({ ...row, payments: payStmt.all(row.id) }));
  res.json({ data: enriched });
});

erpRouter.post('/invoices', requireAuth, requireRoles('admin', 'manager', 'accountant'), (req, res) => {
  const clientId = intOrNull(req.body?.client_id);
  const subtotal = Math.max(0, num(req.body?.subtotal, 0));
  if (!clientId || subtotal <= 0) {
    res.status(400).json({ error: 'Client and positive subtotal amount are required.' });
    return;
  }
  const client = db.prepare(`SELECT id, partner_id FROM clients WHERE id = ?`).get(clientId) as
    | { id: number; partner_id: number | null }
    | undefined;
  if (!client) return void res.status(404).json({ error: 'Client not found' });
  const settings = db.prepare(`SELECT invoice_prefix, currency, default_tax_rate FROM settings WHERE id = 1`).get() as {
    invoice_prefix: string;
    currency: string;
    default_tax_rate: number;
  };
  const taxRate = Math.min(100, Math.max(0, num(req.body?.tax_rate, settings?.default_tax_rate ?? 0)));
  const taxAmount = Math.round(((subtotal * taxRate) / 100) * 100) / 100;
  const totalAmount = Math.round((subtotal + taxAmount) * 100) / 100;
  const today = new Date().toISOString().slice(0, 10);
  const dueDate = str(req.body?.due_date, 20) || new Date(Date.now() + 14 * 86400000).toISOString().slice(0, 10);

  try {
    const invoiceNo = nextSequence('invoices', settings?.invoice_prefix || 'SICS-INV');
    const result = db
      .prepare(
        `INSERT INTO invoices (invoice_no, client_id, partner_id, application_id, issue_date, due_date, currency, subtotal, tax_rate, tax_amount, total_amount, paid_amount, status, notes, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`
      )
      .run(
        invoiceNo,
        clientId,
        client.partner_id,
        intOrNull(req.body?.application_id),
        str(req.body?.issue_date, 20) || today,
        dueDate,
        str(req.body?.currency, 10) || settings?.currency || 'INR',
        subtotal,
        taxRate,
        taxAmount,
        totalAmount,
        dueDate < today ? 'Overdue' : 'Unpaid',
        str(req.body?.notes, 1000),
        req.user!.id
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'invoices', id, `${invoiceNo} · ${totalAmount}`);
    res.status(201).json({ id, invoice_no: invoiceNo });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.post('/invoices/:id/payments', requireAuth, requireRoles('admin', 'manager', 'accountant'), (req, res) => {
  const invoiceId = intOrNull(req.params.id);
  const amount = Math.round(num(req.body?.amount, 0) * 100) / 100;
  if (!invoiceId || amount <= 0) {
    res.status(400).json({ error: 'Valid invoice and positive payment amount are required.' });
    return;
  }
  const inv = db.prepare(`SELECT id, invoice_no, partner_id, total_amount, paid_amount, status FROM invoices WHERE id = ?`).get(invoiceId) as
    | Record<string, any>
    | undefined;
  if (!inv) return void res.status(404).json({ error: 'Invoice not found' });
  if (inv.status === 'Void') return void res.status(400).json({ error: 'Cannot record payment on a voided invoice.' });

  try {
    db.exec('BEGIN IMMEDIATE');
    db.prepare(
      `INSERT INTO payments (invoice_id, amount, payment_date, method, reference_no, notes, recorded_by)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      invoiceId,
      amount,
      str(req.body?.payment_date, 20) || new Date().toISOString().slice(0, 10),
      str(req.body?.method, 30) || 'Bank Transfer',
      str(req.body?.reference_no, 100),
      str(req.body?.notes, 400),
      req.user!.id
    );
    recalcInvoiceStatus(invoiceId);
    db.exec('COMMIT');
    logAudit(req.user!.id, 'PAYMENT', 'invoices', invoiceId, `Recorded ${amount} on ${inv.invoice_no}`);
    pushNotification('Payment recorded', `Payment of ${amount} logged for ${inv.invoice_no}`, 'Finance', null, inv.partner_id);
    res.status(201).json({ ok: true });
  } catch (err) {
    db.exec('ROLLBACK');
    handleSqliteError(res, err);
  }
});

erpRouter.put('/invoices/:id', requireAuth, requireRoles('admin', 'manager', 'accountant'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  const existing = db.prepare(`SELECT * FROM invoices WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Invoice not found' });
  try {
    db.prepare(`UPDATE invoices SET status = ?, notes = ?, updated_at = datetime('now') WHERE id = ?`).run(
      str(req.body?.status ?? existing.status, 30),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'invoices', id, str(req.body?.status ?? existing.status, 30));
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

// ============================================================================
// 10. CERTIFICATES
// ============================================================================

erpRouter.get('/certificates', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const status = str(req.query.status, 40);
  const search = str(req.query.search, 120).toLowerCase();

  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('c.partner_id = ?');
    args.push(partnerScope);
  }
  if (status && status !== 'All') {
    clauses.push('c.status = ?');
    args.push(status);
  }
  if (search) {
    clauses.push('(LOWER(c.certificate_no) LIKE ? OR LOWER(cl.company_name) LIKE ? OR LOWER(c.standard) LIKE ? OR LOWER(c.scope) LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT c.*, cl.company_name as client_name, p.company_name as partner_name,
              cb.name as cb_name, a.application_no
       FROM certificates c
       JOIN clients cl ON cl.id = c.client_id
       LEFT JOIN partners p ON p.id = c.partner_id
       LEFT JOIN certification_bodies cb ON cb.id = c.cb_id
       LEFT JOIN iso_applications a ON a.id = c.application_id
       ${where}
       ORDER BY c.expiry_date ASC`
    )
    .all(...args);
  res.json({ data: rows });
});

erpRouter.post('/certificates', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const clientId = intOrNull(req.body?.client_id);
  const standard = str(req.body?.standard, 100);
  const scope = str(req.body?.scope, 600);
  const issueDate = str(req.body?.issue_date, 20);
  const expiryDate = str(req.body?.expiry_date, 20);
  if (!clientId || !standard || !scope || !issueDate || !expiryDate) {
    res.status(400).json({ error: 'Client, standard, scope, issue date, and expiry date are required.' });
    return;
  }
  const client = db.prepare(`SELECT id, partner_id, company_name FROM clients WHERE id = ?`).get(clientId) as
    | { id: number; partner_id: number | null; company_name: string }
    | undefined;
  if (!client) return void res.status(404).json({ error: 'Client not found' });

  const settings = db.prepare(`SELECT certificate_prefix FROM settings WHERE id = 1`).get() as { certificate_prefix: string };
  try {
    const certNo = str(req.body?.certificate_no, 80) || nextSequence('certificates', settings?.certificate_prefix || 'SICS-CERT');
    const result = db
      .prepare(
        `INSERT INTO certificates (certificate_no, client_id, partner_id, application_id, cb_id, standard, scope, issue_date, surveillance_1_date, surveillance_2_date, expiry_date, status, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        certNo,
        clientId,
        client.partner_id,
        intOrNull(req.body?.application_id),
        intOrNull(req.body?.cb_id),
        standard,
        scope,
        issueDate,
        str(req.body?.surveillance_1_date, 20) || null,
        str(req.body?.surveillance_2_date, 20) || null,
        expiryDate,
        str(req.body?.status, 30) || 'Valid',
        str(req.body?.notes, 1000)
      );
    const id = Number(result.lastInsertRowid);
    const appId = intOrNull(req.body?.application_id);
    if (appId) {
      db.prepare(`UPDATE iso_applications SET stage = 'Certificate Issued', updated_at = datetime('now') WHERE id = ?`).run(appId);
    }
    logAudit(req.user!.id, 'CREATE', 'certificates', id, `${certNo} · ${standard}`);
    pushNotification('Certificate issued', `${certNo} issued to ${client.company_name} (${standard})`, 'Certificates', null, client.partner_id);
    res.status(201).json({ id, certificate_no: certNo });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/certificates/:id', requireAuth, requireRoles('admin', 'manager'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  const existing = db.prepare(`SELECT * FROM certificates WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Certificate not found' });
  try {
    db.prepare(
      `UPDATE certificates SET
        standard = ?, scope = ?, issue_date = ?, surveillance_1_date = ?, surveillance_2_date = ?,
        expiry_date = ?, status = ?, notes = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      str(req.body?.standard ?? existing.standard, 100),
      str(req.body?.scope ?? existing.scope, 600),
      str(req.body?.issue_date ?? existing.issue_date, 20),
      str(req.body?.surveillance_1_date ?? existing.surveillance_1_date, 20) || null,
      str(req.body?.surveillance_2_date ?? existing.surveillance_2_date, 20) || null,
      str(req.body?.expiry_date ?? existing.expiry_date, 20),
      str(req.body?.status ?? existing.status, 30),
      str(req.body?.notes ?? existing.notes, 1000),
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'certificates', id, str(req.body?.status ?? existing.status, 30));
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/certificates/:id', requireAuth, requireRoles('admin'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  db.prepare(`DELETE FROM certificates WHERE id = ?`).run(id);
  logAudit(req.user!.id, 'DELETE', 'certificates', id);
  res.json({ ok: true });
});

// ============================================================================
// 11. EMPLOYEES & USER ACCOUNTS (Admin / Manager only)
// ============================================================================

erpRouter.get('/employees', requireAuth, requireRoles('admin', 'manager'), (_req, res) => {
  const rows = db
    .prepare(
      `SELECT u.id, u.full_name, u.email, u.role, u.department, u.job_title, u.phone, u.partner_id, u.is_active, u.created_at,
              p.company_name as partner_name
       FROM users u
       LEFT JOIN partners p ON p.id = u.partner_id
       ORDER BY u.id DESC`
    )
    .all();
  res.json({ data: rows });
});

erpRouter.post('/employees', requireAuth, requireRoles('admin'), (req, res) => {
  const fullName = str(req.body?.full_name, 120);
  const email = str(req.body?.email, 160).toLowerCase();
  const password = String(req.body?.password ?? '');
  const role = str(req.body?.role, 30) as UserRole;
  const partnerId = role === 'partner' ? intOrNull(req.body?.partner_id) : null;

  if (!fullName || !isValidEmail(email) || !isStrongPassword(password)) {
    return void res.status(400).json({ error: 'Full name, valid email, and password (8+ chars) are required.' });
  }
  if (!VALID_ROLES.includes(role)) {
    return void res.status(400).json({ error: 'Invalid role selected.' });
  }
  if (role === 'partner' && !partnerId) {
    return void res.status(400).json({ error: 'Partner accounts must be linked to a Partner organization.' });
  }
  try {
    const { hash, salt } = hashPassword(password);
    const result = db
      .prepare(
        `INSERT INTO users (full_name, email, password_hash, password_salt, role, department, job_title, phone, partner_id, is_active)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
      )
      .run(
        fullName,
        email,
        hash,
        salt,
        role,
        str(req.body?.department, 80) || (role === 'partner' ? 'Partner Portal' : 'Operations'),
        str(req.body?.job_title, 80) || (role === 'partner' ? 'Partner User' : 'Staff'),
        str(req.body?.phone, 60),
        partnerId
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'users', id, `${email} (${role})`);
    res.status(201).json({ id });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/employees/:id', requireAuth, requireRoles('admin'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid user ID' });
  const existing = db.prepare(`SELECT * FROM users WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'User not found' });

  const nextRole = str(req.body?.role ?? existing.role, 30) as UserRole;
  if (!VALID_ROLES.includes(nextRole)) {
    return void res.status(400).json({ error: 'Invalid role' });
  }
  const partnerId = nextRole === 'partner' ? intOrNull(req.body?.partner_id ?? existing.partner_id) : null;
  if (nextRole === 'partner' && !partnerId) {
    return void res.status(400).json({ error: 'Partner accounts must be linked to a Partner organization.' });
  }
  const nextActive = req.body?.is_active !== undefined ? (req.body.is_active ? 1 : 0) : existing.is_active;
  if (id === req.user!.id && !nextActive) {
    return void res.status(400).json({ error: 'You cannot deactivate your own active session.' });
  }

  try {
    db.prepare(
      `UPDATE users SET full_name = ?, role = ?, department = ?, job_title = ?, phone = ?, partner_id = ?, is_active = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      str(req.body?.full_name ?? existing.full_name, 120),
      nextRole,
      str(req.body?.department ?? existing.department, 80),
      str(req.body?.job_title ?? existing.job_title, 80),
      str(req.body?.phone ?? existing.phone, 60),
      partnerId,
      nextActive,
      id
    );
    if (req.body?.new_password) {
      const pw = String(req.body.new_password);
      if (!isStrongPassword(pw)) {
        return void res.status(400).json({ error: 'New password must be at least 8 characters.' });
      }
      const { hash, salt } = hashPassword(pw);
      db.prepare(`UPDATE users SET password_hash = ?, password_salt = ? WHERE id = ?`).run(hash, salt, id);
    }
    logAudit(req.user!.id, 'UPDATE', 'users', id, `role=${nextRole}, active=${nextActive}`);
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

// ============================================================================
// 12. TASKS & FOLLOW-UPS
// ============================================================================

erpRouter.get('/tasks', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const status = str(req.query.status, 30);
  const clauses: string[] = [];
  const args: (string | number)[] = [];
  if (partnerScope !== null) {
    clauses.push('t.partner_id = ?');
    args.push(partnerScope);
  }
  if (status && status !== 'All') {
    clauses.push('t.status = ?');
    args.push(status);
  }
  const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(
      `SELECT t.*, u.full_name as assigned_name, p.company_name as partner_name
       FROM tasks t
       LEFT JOIN users u ON u.id = t.assigned_to
       LEFT JOIN partners p ON p.id = t.partner_id
       ${where}
       ORDER BY CASE t.status WHEN 'Completed' THEN 1 WHEN 'Cancelled' THEN 2 ELSE 0 END,
                CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date ASC, t.id DESC`
    )
    .all(...args);
  res.json({ data: rows });
});

erpRouter.post('/tasks', requireAuth, (req, res) => {
  const title = str(req.body?.title, 180);
  if (!title) return void res.status(400).json({ error: 'Task title is required.' });
  try {
    const partnerId = resolvePartnerIdForWrite(req, req.body?.partner_id);
    const result = db
      .prepare(
        `INSERT INTO tasks (title, description, module, assigned_to, partner_id, priority, status, due_date, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        title,
        str(req.body?.description, 1000),
        str(req.body?.module, 60) || 'General',
        isPartnerUser(req.user!) ? req.user!.id : intOrNull(req.body?.assigned_to),
        partnerId,
        str(req.body?.priority, 20) || 'Medium',
        str(req.body?.status, 30) || 'Open',
        str(req.body?.due_date, 20) || null,
        req.user!.id
      );
    const id = Number(result.lastInsertRowid);
    logAudit(req.user!.id, 'CREATE', 'tasks', id, title);
    res.status(201).json({ id });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.put('/tasks/:id', requireAuth, (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid task ID' });
  const existing = db.prepare(`SELECT * FROM tasks WHERE id = ?`).get(id) as Record<string, any> | undefined;
  if (!existing) return void res.status(404).json({ error: 'Task not found' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null && existing.partner_id !== partnerScope) {
    return void res.status(403).json({ error: 'Access denied' });
  }
  try {
    db.prepare(
      `UPDATE tasks SET title = ?, description = ?, module = ?, assigned_to = ?, priority = ?, status = ?, due_date = ?, updated_at = datetime('now')
       WHERE id = ?`
    ).run(
      str(req.body?.title ?? existing.title, 180),
      str(req.body?.description ?? existing.description, 1000),
      str(req.body?.module ?? existing.module, 60),
      partnerScope !== null ? existing.assigned_to : intOrNull(req.body?.assigned_to ?? existing.assigned_to),
      str(req.body?.priority ?? existing.priority, 20),
      str(req.body?.status ?? existing.status, 30),
      str(req.body?.due_date ?? existing.due_date, 20) || null,
      id
    );
    logAudit(req.user!.id, 'UPDATE', 'tasks', id, str(req.body?.status ?? existing.status, 30));
    res.json({ ok: true });
  } catch (err) {
    handleSqliteError(res, err);
  }
});

erpRouter.delete('/tasks/:id', requireAuth, requireRoles('admin', 'manager', 'employee'), (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  db.prepare(`DELETE FROM tasks WHERE id = ?`).run(id);
  res.json({ ok: true });
});

// ============================================================================
// 13. NOTIFICATIONS
// ============================================================================

erpRouter.get('/notifications', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const rows =
    partnerScope !== null
      ? db
          .prepare(
            `SELECT * FROM notifications WHERE partner_id = ? OR user_id = ? ORDER BY id DESC LIMIT 60`
          )
          .all(partnerScope, req.user!.id)
      : db
          .prepare(
            `SELECT * FROM notifications WHERE user_id IS NULL OR user_id = ? ORDER BY id DESC LIMIT 60`
          )
          .all(req.user!.id);
  res.json({ data: rows });
});

erpRouter.post('/notifications/:id/read', requireAuth, (req, res) => {
  const id = intOrNull(req.params.id);
  if (!id) return void res.status(400).json({ error: 'Invalid ID' });
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null) {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND (partner_id = ? OR user_id = ?)`).run(
      id,
      partnerScope,
      req.user!.id
    );
  } else {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE id = ? AND (user_id IS NULL OR user_id = ?)`).run(
      id,
      req.user!.id
    );
  }
  res.json({ ok: true });
});

erpRouter.post('/notifications/read-all', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  if (partnerScope !== null) {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE partner_id = ? OR user_id = ?`).run(partnerScope, req.user!.id);
  } else {
    db.prepare(`UPDATE notifications SET is_read = 1 WHERE user_id IS NULL OR user_id = ?`).run(req.user!.id);
  }
  res.json({ ok: true });
});

// ============================================================================
// 14. REPORTS & CSV EXPORTS
// ============================================================================

erpRouter.get('/reports/summary', requireAuth, (req, res) => {
  const partnerScope = getPartnerScopeId(req.user!);
  const isPartner = partnerScope !== null;
  const pWhere = isPartner ? 'WHERE partner_id = ?' : '';
  const pArgs = isPartner ? [partnerScope] : [];

  const leadsBySource = db
    .prepare(`SELECT source, COUNT(*) as count, COALESCE(SUM(estimated_value), 0) as value FROM leads ${pWhere} GROUP BY source ORDER BY count DESC`)
    .all(...pArgs);

  const revenueByPartner = isPartner
    ? []
    : db
        .prepare(
          `SELECT COALESCE(p.company_name, 'Direct (In-house)') as partner_name,
                  COUNT(DISTINCT a.id) as applications,
                  COALESCE(SUM(CASE WHEN i.status NOT IN ('Void','Draft') THEN i.total_amount ELSE 0 END), 0) as billed,
                  COALESCE(SUM(CASE WHEN i.status NOT IN ('Void','Draft') THEN i.paid_amount ELSE 0 END), 0) as collected
           FROM clients cl
           LEFT JOIN partners p ON p.id = cl.partner_id
           LEFT JOIN iso_applications a ON a.client_id = cl.id
           LEFT JOIN invoices i ON i.client_id = cl.id
           GROUP BY COALESCE(p.id, 0)
           ORDER BY billed DESC`
        )
        .all();

  const certByStatus = db
    .prepare(`SELECT status, COUNT(*) as count FROM certificates ${pWhere} GROUP BY status ORDER BY count DESC`)
    .all(...pArgs);

  const appsByCb = db
    .prepare(
      `SELECT COALESCE(cb.name, 'Unassigned') as cb_name, COUNT(*) as count
       FROM iso_applications a
       LEFT JOIN certification_bodies cb ON cb.id = a.cb_id
       ${isPartner ? 'WHERE a.partner_id = ?' : ''}
       GROUP BY COALESCE(cb.id, 0)
       ORDER BY count DESC`
    )
    .all(...pArgs);

  res.json({ leadsBySource, revenueByPartner, certByStatus, appsByCb });
});

erpRouter.get('/reports/export/:dataset', requireAuth, (req, res) => {
  const dataset = str(req.params.dataset, 40);
  const partnerScope = getPartnerScopeId(req.user!);
  const isPartner = partnerScope !== null;
  const pWhere = isPartner ? 'WHERE partner_id = ?' : '';
  const pArgs = isPartner ? [partnerScope] : [];

  if (dataset === 'leads') {
    const rows = db.prepare(`SELECT company_name, contact_person, email, phone, country, source, standard, estimated_value, lead_status, stage, next_follow_up FROM leads ${pWhere} ORDER BY id DESC`).all(...pArgs) as Array<Record<string, unknown>>;
    return sendCsv(res, 'star-erp-leads.csv', ['company_name', 'contact_person', 'email', 'phone', 'country', 'source', 'standard', 'estimated_value', 'lead_status', 'stage', 'next_follow_up'], rows);
  }
  if (dataset === 'clients') {
    const rows = db.prepare(`SELECT client_code, company_name, industry, contact_person, email, phone, city, country, employee_count, status FROM clients ${pWhere} ORDER BY id DESC`).all(...pArgs) as Array<Record<string, unknown>>;
    return sendCsv(res, 'star-erp-clients.csv', ['client_code', 'company_name', 'industry', 'contact_person', 'email', 'phone', 'city', 'country', 'employee_count', 'status'], rows);
  }
  if (dataset === 'applications') {
    const rows = db.prepare(`SELECT a.application_no, cl.company_name as client_name, a.standard, a.audit_type, a.stage, a.audit_date, a.target_date, a.fee_amount FROM iso_applications a JOIN clients cl ON cl.id = a.client_id ${isPartner ? 'WHERE a.partner_id = ?' : ''} ORDER BY a.id DESC`).all(...pArgs) as Array<Record<string, unknown>>;
    return sendCsv(res, 'star-erp-applications.csv', ['application_no', 'client_name', 'standard', 'audit_type', 'stage', 'audit_date', 'target_date', 'fee_amount'], rows);
  }
  if (dataset === 'invoices') {
    const rows = db.prepare(`SELECT i.invoice_no, cl.company_name as client_name, i.issue_date, i.due_date, i.currency, i.total_amount, i.paid_amount, i.status FROM invoices i JOIN clients cl ON cl.id = i.client_id ${isPartner ? 'WHERE i.partner_id = ?' : ''} ORDER BY i.id DESC`).all(...pArgs) as Array<Record<string, unknown>>;
    return sendCsv(res, 'star-erp-invoices.csv', ['invoice_no', 'client_name', 'issue_date', 'due_date', 'currency', 'total_amount', 'paid_amount', 'status'], rows);
  }
  if (dataset === 'certificates') {
    const rows = db.prepare(`SELECT c.certificate_no, cl.company_name as client_name, c.standard, c.issue_date, c.surveillance_1_date, c.surveillance_2_date, c.expiry_date, c.status FROM certificates c JOIN clients cl ON cl.id = c.client_id ${isPartner ? 'WHERE c.partner_id = ?' : ''} ORDER BY c.expiry_date ASC`).all(...pArgs) as Array<Record<string, unknown>>;
    return sendCsv(res, 'star-erp-certificates.csv', ['certificate_no', 'client_name', 'standard', 'issue_date', 'surveillance_1_date', 'surveillance_2_date', 'expiry_date', 'status'], rows);
  }
  res.status(400).json({ error: 'Unknown export dataset' });
});

// ============================================================================
// 15. SETTINGS
// ============================================================================

erpRouter.get('/settings', requireAuth, (_req, res) => {
  const settings = db.prepare(`SELECT * FROM settings WHERE id = 1`).get();
  res.json({ settings });
});

erpRouter.put('/settings', requireAuth, requireRoles('admin'), (req, res) => {
  const existing = db.prepare(`SELECT * FROM settings WHERE id = 1`).get() as Record<string, any>;
  db.prepare(
    `UPDATE settings SET
      company_name = ?, legal_name = ?, tagline = ?, email = ?, phone = ?, address = ?, website = ?,
      tax_label = ?, default_tax_rate = ?, currency = ?, quote_prefix = ?, invoice_prefix = ?,
      certificate_prefix = ?, renewal_alert_days = ?, updated_at = datetime('now')
     WHERE id = 1`
  ).run(
    str(req.body?.company_name ?? existing.company_name, 160),
    str(req.body?.legal_name ?? existing.legal_name, 160),
    str(req.body?.tagline ?? existing.tagline, 200),
    str(req.body?.email ?? existing.email, 160),
    str(req.body?.phone ?? existing.phone, 60),
    str(req.body?.address ?? existing.address, 260),
    str(req.body?.website ?? existing.website, 160),
    str(req.body?.tax_label ?? existing.tax_label, 30),
    Math.min(100, Math.max(0, num(req.body?.default_tax_rate ?? existing.default_tax_rate, 0))),
    str(req.body?.currency ?? existing.currency, 10) || 'INR',
    str(req.body?.quote_prefix ?? existing.quote_prefix, 20) || 'SICS-QT',
    str(req.body?.invoice_prefix ?? existing.invoice_prefix, 20) || 'SICS-INV',
    str(req.body?.certificate_prefix ?? existing.certificate_prefix, 20) || 'SICS-CERT',
    Math.min(365, Math.max(7, Math.round(num(req.body?.renewal_alert_days ?? existing.renewal_alert_days, 60))))
  );
  logAudit(req.user!.id, 'UPDATE', 'settings', 1, 'Organization settings updated');
  res.json({ settings: db.prepare(`SELECT * FROM settings WHERE id = 1`).get() });
});

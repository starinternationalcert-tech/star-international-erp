import { Router } from 'express';
import { db } from '../db.ts';
import { requireAuth, getPartnerScopeId } from '../auth.ts';

export const dashboardRouter = Router();

dashboardRouter.get('/', requireAuth, (req, res) => {
  const user = req.user!;
  const partnerScope = getPartnerScopeId(user);
  const isPartner = partnerScope !== null;

  const pWhere = isPartner ? 'WHERE partner_id = ?' : '';
  const pAnd = isPartner ? 'AND partner_id = ?' : '';
  const pArgs = isPartner ? [partnerScope] : [];

  const totalLeads = (db.prepare(`SELECT COUNT(*) as c FROM leads ${pWhere}`).get(...pArgs) as { c: number }).c;
  const openLeads = (
    db.prepare(`SELECT COUNT(*) as c FROM leads WHERE stage NOT IN ('Won', 'Lost') ${pAnd}`).get(...pArgs) as { c: number }
  ).c;
  const pipelineValue = (
    db.prepare(`SELECT COALESCE(SUM(estimated_value), 0) as s FROM leads WHERE stage NOT IN ('Won', 'Lost') ${pAnd}`).get(...pArgs) as { s: number }
  ).s;

  const totalClients = (db.prepare(`SELECT COUNT(*) as c FROM clients ${pWhere}`).get(...pArgs) as { c: number }).c;
  const activePartners = isPartner
    ? 1
    : (db.prepare(`SELECT COUNT(*) as c FROM partners WHERE status = 'Active'`).get() as { c: number }).c;
  const totalPartners = isPartner
    ? 1
    : (db.prepare(`SELECT COUNT(*) as c FROM partners`).get() as { c: number }).c;

  const activeApplications = (
    db
      .prepare(`SELECT COUNT(*) as c FROM iso_applications WHERE stage NOT IN ('Certificate Issued', 'Rejected') ${pAnd}`)
      .get(...pArgs) as { c: number }
  ).c;

  const totalCertificates = (
    db.prepare(`SELECT COUNT(*) as c FROM certificates ${pWhere}`).get(...pArgs) as { c: number }
  ).c;
  const validCertificates = (
    db.prepare(`SELECT COUNT(*) as c FROM certificates WHERE status IN ('Valid', 'Expiring Soon') ${pAnd}`).get(...pArgs) as { c: number }
  ).c;

  const settings = db.prepare(`SELECT currency, renewal_alert_days FROM settings WHERE id = 1`).get() as {
    currency: string;
    renewal_alert_days: number;
  };
  const alertDays = settings?.renewal_alert_days ?? 60;
  const todayStr = new Date().toISOString().slice(0, 10);
  const cutoffDate = new Date(Date.now() + alertDays * 86400000).toISOString().slice(0, 10);

  const expiringCerts = db
    .prepare(
      `SELECT c.id, c.certificate_no, c.standard, c.expiry_date, c.status, cl.company_name as client_name
       FROM certificates c
       JOIN clients cl ON cl.id = c.client_id
       WHERE c.expiry_date >= ? AND c.expiry_date <= ? AND c.status NOT IN ('Withdrawn', 'Expired')
       ${isPartner ? 'AND c.partner_id = ?' : ''}
       ORDER BY c.expiry_date ASC
       LIMIT 6`
    )
    .all(...(isPartner ? [todayStr, cutoffDate, partnerScope] : [todayStr, cutoffDate]));

  const expiringCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM certificates
         WHERE expiry_date >= ? AND expiry_date <= ? AND status NOT IN ('Withdrawn', 'Expired')
         ${pAnd}`
      )
      .get(...(isPartner ? [todayStr, cutoffDate, partnerScope] : [todayStr, cutoffDate])) as { c: number }
  ).c;

  const financeTotals = db
    .prepare(
      `SELECT
        COALESCE(SUM(CASE WHEN status != 'Void' AND status != 'Draft' THEN total_amount ELSE 0 END), 0) as billed,
        COALESCE(SUM(CASE WHEN status != 'Void' AND status != 'Draft' THEN paid_amount ELSE 0 END), 0) as collected,
        COALESCE(SUM(CASE WHEN status IN ('Unpaid', 'Partial', 'Overdue') THEN total_amount - paid_amount ELSE 0 END), 0) as receivable,
        COUNT(CASE WHEN status = 'Overdue' OR (status IN ('Unpaid', 'Partial') AND due_date < ?) THEN 1 END) as overdue_count
       FROM invoices
       ${pWhere}`
    )
    .get(...(isPartner ? [todayStr, partnerScope] : [todayStr])) as {
    billed: number;
    collected: number;
    receivable: number;
    overdue_count: number;
  };

  const pendingQuotesCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM quotations WHERE status IN ('Draft', 'Sent') ${pAnd}`)
      .get(...pArgs) as { c: number }
  ).c;

  const pendingDocsCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM documents WHERE status IN ('Pending Review', 'Revision Required') ${pAnd}`)
      .get(...pArgs) as { c: number }
  ).c;

  const openTasksCount = (
    db
      .prepare(`SELECT COUNT(*) as c FROM tasks WHERE status IN ('Open', 'In Progress') ${pAnd}`)
      .get(...pArgs) as { c: number }
  ).c;

  const overdueTasksCount = (
    db
      .prepare(
        `SELECT COUNT(*) as c FROM tasks WHERE status IN ('Open', 'In Progress') AND due_date IS NOT NULL AND due_date < ? ${pAnd}`
      )
      .get(...(isPartner ? [todayStr, partnerScope] : [todayStr])) as { c: number }
  ).c;

  const unreadNotifications = (
    db
      .prepare(
        isPartner
          ? `SELECT COUNT(*) as c FROM notifications WHERE is_read = 0 AND (partner_id = ? OR user_id = ?)`
          : `SELECT COUNT(*) as c FROM notifications WHERE is_read = 0 AND (user_id IS NULL OR user_id = ?)`
      )
      .get(...(isPartner ? [partnerScope, user.id] : [user.id])) as { c: number }
  ).c;

  // Pipeline breakdowns
  const leadsByStage = db
    .prepare(
      `SELECT stage, COUNT(*) as count, COALESCE(SUM(estimated_value), 0) as value
       FROM leads ${pWhere}
       GROUP BY stage`
    )
    .all(...pArgs) as Array<{ stage: string; count: number; value: number }>;

  const appsByStage = db
    .prepare(
      `SELECT stage, COUNT(*) as count
       FROM iso_applications ${pWhere}
       GROUP BY stage`
    )
    .all(...pArgs) as Array<{ stage: string; count: number }>;

  const standardsBreakdown = db
    .prepare(
      `SELECT standard, COUNT(*) as count
       FROM iso_applications ${pWhere}
       GROUP BY standard
       ORDER BY count DESC
       LIMIT 6`
    )
    .all(...pArgs) as Array<{ standard: string; count: number }>;

  // Upcoming tasks
  const upcomingTasks = db
    .prepare(
      `SELECT t.id, t.title, t.module, t.priority, t.status, t.due_date, u.full_name as assigned_name
       FROM tasks t
       LEFT JOIN users u ON u.id = t.assigned_to
       WHERE t.status IN ('Open', 'In Progress') ${isPartner ? 'AND t.partner_id = ?' : ''}
       ORDER BY CASE WHEN t.due_date IS NULL THEN 1 ELSE 0 END, t.due_date ASC, t.id DESC
       LIMIT 6`
    )
    .all(...pArgs);

  // Recent applications
  const recentApplications = db
    .prepare(
      `SELECT a.id, a.application_no, a.standard, a.audit_type, a.stage, a.fee_amount, a.target_date,
              cl.company_name as client_name, cb.name as cb_name
       FROM iso_applications a
       JOIN clients cl ON cl.id = a.client_id
       LEFT JOIN certification_bodies cb ON cb.id = a.cb_id
       ${isPartner ? 'WHERE a.partner_id = ?' : ''}
       ORDER BY a.id DESC
       LIMIT 6`
    )
    .all(...pArgs);

  // Monthly billed vs collected (last 6 months based on issue_date / payment_date)
  const monthlyFinance: Array<{ month: string; billed: number; collected: number }> = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    const label = d.toLocaleString('en-US', { month: 'short' });
    const billed = (
      db
        .prepare(
          `SELECT COALESCE(SUM(total_amount), 0) as s FROM invoices
           WHERE substr(issue_date, 1, 7) = ? AND status NOT IN ('Void', 'Draft') ${pAnd}`
        )
        .get(...(isPartner ? [ym, partnerScope] : [ym])) as { s: number }
    ).s;
    const collected = (
      db
        .prepare(
          `SELECT COALESCE(SUM(p.amount), 0) as s FROM payments p
           JOIN invoices i ON i.id = p.invoice_id
           WHERE substr(p.payment_date, 1, 7) = ? ${isPartner ? 'AND i.partner_id = ?' : ''}`
        )
        .get(...(isPartner ? [ym, partnerScope] : [ym])) as { s: number }
    ).s;
    monthlyFinance.push({ month: label, billed, collected });
  }

  // Recent audit logs (admin/manager only)
  const recentActivity =
    user.role === 'admin' || user.role === 'manager'
      ? db
          .prepare(
            `SELECT l.id, l.action, l.entity, l.entity_id, l.details, l.created_at, u.full_name as user_name
             FROM audit_logs l
             LEFT JOIN users u ON u.id = l.user_id
             ORDER BY l.id DESC
             LIMIT 8`
          )
          .all()
      : [];

  res.json({
    currency: settings?.currency || 'INR',
    renewalAlertDays: alertDays,
    kpis: {
      totalLeads,
      openLeads,
      pipelineValue,
      totalClients,
      activePartners,
      totalPartners,
      activeApplications,
      totalCertificates,
      validCertificates,
      expiringCount,
      billed: financeTotals.billed,
      collected: financeTotals.collected,
      receivable: financeTotals.receivable,
      overdueInvoices: financeTotals.overdue_count,
      pendingQuotesCount,
      pendingDocsCount,
      openTasksCount,
      overdueTasksCount,
      unreadNotifications,
    },
    leadsByStage,
    appsByStage,
    standardsBreakdown,
    monthlyFinance,
    expiringCerts,
    upcomingTasks,
    recentApplications,
    recentActivity,
  });
});

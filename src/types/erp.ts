export type UserRole = 'admin' | 'manager' | 'accountant' | 'employee' | 'partner';

export type ModuleKey =
  | 'dashboard'
  | 'leads'
  | 'clients'
  | 'partners'
  | 'applications'
  | 'certification-bodies'
  | 'documents'
  | 'quotations'
  | 'finance'
  | 'certificates'
  | 'employees'
  | 'tasks'
  | 'notifications'
  | 'reports'
  | 'settings';

export interface AuthUser {
  id: number;
  full_name: string;
  email: string;
  role: UserRole;
  department: string;
  job_title: string;
  phone: string;
  partner_id: number | null;
  is_active: number;
  partner_name?: string | null;
  created_at?: string;
}

export interface Settings {
  id: number;
  company_name: string;
  legal_name: string;
  tagline: string;
  email: string;
  phone: string;
  address: string;
  website: string;
  tax_label: string;
  default_tax_rate: number;
  currency: string;
  quote_prefix: string;
  invoice_prefix: string;
  certificate_prefix: string;
  renewal_alert_days: number;
}

export interface PartnerPrice {
  id?: number;
  partner_id?: number;
  standard: string;
  base_price: number;
  notes?: string;
}

export interface Lookups {
  clients: Array<{ id: number; client_code: string; company_name: string; partner_id: number | null }>;
  partners: Array<{ id: number; partner_code: string; company_name: string }>;
  certificationBodies: Array<{ id: number; code: string; name: string; accreditation: string; standards_supported: string; base_fee: number }>;
  employees: Array<{ id: number; full_name: string; role: UserRole; department: string }>;
  applications: Array<{ id: number; application_no: string; standard: string; client_id: number; client_name: string }>;
  partnerPricing: PartnerPrice[];
}

export interface DashboardData {
  currency: string;
  renewalAlertDays: number;
  kpis: {
    totalLeads: number;
    openLeads: number;
    pipelineValue: number;
    totalClients: number;
    activePartners: number;
    totalPartners: number;
    activeApplications: number;
    totalCertificates: number;
    validCertificates: number;
    expiringCount: number;
    billed: number;
    collected: number;
    receivable: number;
    overdueInvoices: number;
    pendingQuotesCount: number;
    pendingDocsCount: number;
    openTasksCount: number;
    overdueTasksCount: number;
    unreadNotifications: number;
  };
  leadsByStage: Array<{ stage: string; count: number; value: number }>;
  appsByStage: Array<{ stage: string; count: number }>;
  standardsBreakdown: Array<{ standard: string; count: number }>;
  monthlyFinance: Array<{ month: string; billed: number; collected: number }>;
  expiringCerts: Array<{ id: number; certificate_no: string; standard: string; expiry_date: string; status: string; client_name: string }>;
  upcomingTasks: Array<{ id: number; title: string; module: string; priority: string; status: string; due_date: string | null; assigned_name: string | null }>;
  recentApplications: Array<{ id: number; application_no: string; standard: string; audit_type: string; stage: string; fee_amount: number; target_date: string | null; client_name: string; cb_name: string | null }>;
  recentActivity: Array<{ id: number; action: string; entity: string; entity_id: number | null; details: string; created_at: string; user_name: string | null }>;
}

export interface Lead {
  id: number;
  company_name: string;
  contact_person: string;
  email: string;
  phone: string;
  country: string;
  source: string;
  standard: string;
  estimated_value: number;
  stage: string;
  lead_status: 'Pending' | 'Active';
  converted_client_id?: number | null;
  converted_client_code?: string | null;
  converted_application_id?: number | null;
  converted_application_no?: string | null;
  partner_id: number | null;
  partner_name?: string | null;
  assigned_to: number | null;
  assigned_name?: string | null;
  next_follow_up: string | null;
  notes: string;
  created_at: string;
}

export interface Client {
  id: number;
  client_code: string;
  company_name: string;
  industry: string;
  contact_person: string;
  email: string;
  phone: string;
  address: string;
  city: string;
  country: string;
  employee_count: number;
  tax_id: string;
  source?: string;
  partner_id: number | null;
  partner_name?: string | null;
  account_manager_id: number | null;
  manager_name?: string | null;
  status: string;
  notes: string;
  applications_count?: number;
  certificates_count?: number;
}

export interface Partner {
  id: number;
  partner_code: string;
  company_name: string;
  contact_person: string;
  email: string;
  phone: string;
  country: string;
  city: string;
  commission_rate: number;
  tier: string;
  status: string;
  notes: string;
  clients_count?: number;
  applications_count?: number;
  certificates_count?: number;
  pricing_count?: number;
  standard_prices?: PartnerPrice[];
}

export interface CertificationBody {
  id: number;
  code: string;
  name: string;
  accreditation: string;
  country: string;
  contact_person: string;
  email: string;
  phone: string;
  website: string;
  standards_supported: string;
  base_fee: number;
  turnaround_days: number;
  status: string;
  notes: string;
  applications_count?: number;
  certificates_count?: number;
}

export interface IsoApplication {
  id: number;
  application_no: string;
  client_id: number;
  client_name?: string;
  partner_id: number | null;
  partner_name?: string | null;
  cb_id: number | null;
  cb_name?: string | null;
  assigned_to: number | null;
  assigned_name?: string | null;
  standard: string;
  audit_type: string;
  scope: string;
  sites_count: number;
  stage: string;
  audit_date: string | null;
  target_date: string | null;
  fee_amount: number;
  notes: string;
}

export interface DocumentRecord {
  id: number;
  title: string;
  category: string;
  client_id: number | null;
  client_name?: string | null;
  application_id: number | null;
  application_no?: string | null;
  partner_id: number | null;
  original_filename: string;
  mime_type: string;
  file_size: number;
  status: string;
  notes: string;
  uploaded_by_name?: string | null;
  created_at: string;
}

export interface QuotationItem {
  id?: number;
  description: string;
  quantity: number;
  unit_price: number;
  line_total?: number;
}

export interface Quotation {
  id: number;
  quote_no: string;
  client_id: number;
  client_name?: string;
  partner_id: number | null;
  partner_name?: string | null;
  application_id: number | null;
  issue_date: string;
  valid_until: string;
  currency: string;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  discount_amount: number;
  total_amount: number;
  status: string;
  notes: string;
  items: QuotationItem[];
}

export interface Payment {
  id: number;
  invoice_id: number;
  amount: number;
  payment_date: string;
  method: string;
  reference_no: string;
  notes: string;
}

export interface Invoice {
  id: number;
  invoice_no: string;
  client_id: number;
  client_name?: string;
  partner_id: number | null;
  partner_name?: string | null;
  quotation_id: number | null;
  application_id: number | null;
  issue_date: string;
  due_date: string;
  currency: string;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  status: string;
  notes: string;
  payments: Payment[];
}

export interface Certificate {
  id: number;
  certificate_no: string;
  client_id: number;
  client_name?: string;
  partner_id: number | null;
  partner_name?: string | null;
  application_id: number | null;
  application_no?: string | null;
  cb_id: number | null;
  cb_name?: string | null;
  standard: string;
  scope: string;
  issue_date: string;
  surveillance_1_date: string | null;
  surveillance_2_date: string | null;
  expiry_date: string;
  status: string;
  notes: string;
}

export interface TaskItem {
  id: number;
  title: string;
  description: string;
  module: string;
  related_id?: number | null;
  assigned_to: number | null;
  assigned_name?: string | null;
  partner_id: number | null;
  partner_name?: string | null;
  priority: string;
  status: string;
  due_date: string | null;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  category: string;
  is_read: number;
  created_at: string;
}

export interface ReportsSummary {
  leadsBySource: Array<{ source: string; count: number; value: number }>;
  revenueByPartner: Array<{ partner_name: string; applications: number; billed: number; collected: number }>;
  certByStatus: Array<{ status: string; count: number }>;
  appsByCb: Array<{ cb_name: string; count: number }>;
}

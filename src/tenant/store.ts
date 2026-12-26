import { defaultSendingStatus } from "../mail/sending.js";
import { setting } from "../settings.js";
import { createHash, randomBytes, randomUUID, scryptSync, timingSafeEqual } from "node:crypto";
import { assess, repairNotes, type Assessment } from "../engine/assessment.js";
import { secondOpinion, type SecondOpinion } from "../validation/second.js";
import type { CompareResult } from "../receive/compare.js";
import type { CertificateData } from "../pdf/certificate.js";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { BRAND } from "../brand.js";
import { BlobStore, looksBinary } from "../archive/blobs.js";
import { appendArchiveEntry, verifyArchive, type ArchiveEntry } from "../archive/chain.js";
import { createTotpSecret, totpUri, verifyTotp } from "../access/totp.js";
import { lineNet,
  addAttachmentSource,
  ATTACHMENT_MAX_BYTES,
  ATTACHMENT_MAX_COUNT,
  documentKind,
  germanDate,
  germanMoney,
  invoiceTotals,
  normalizeInvoice,
  type Invoice,
  type InvoiceAttachment,
} from "../engine/invoice.js";
import { readContactRows, readProductRows, type ImportReport } from "../connectors/master-csv.js";

export const MIN_RETENTION_YEARS = 8;
import { invoiceReadiness } from "../engine/readiness.js";
import { checkInvoice, hasErrors, type Finding } from "../engine/rules.js";
import { readDeclaredGross, writeInvoiceXml } from "../engine/xml.js";
import { validateOfficialXml, validatorVersions, type OfficialValidation } from "../validation/official.js";

export type Role = "owner" | "creator" | "approver" | "viewer";

export type Session = {
  userId: string;
  tenantId: string;
  role: Role;
};

export type InvoiceStatus = "draft" | "needs_confirmation" | "approved" | "sent" | "received" | "partial" | "paid" | "rejected";

export type PaymentRecord = {
  id: string;
  amount: number;
  at: string;
  source: string;
};

export type StoredInvoice = {
  id: string;
  tenantId: string;
  status: InvoiceStatus;
  direction: "outgoing" | "incoming";
  format: "cii" | "ubl" | "pdf" | "manual";
  invoice: Invoice;
  xml: string;
  findings: Finding[];
  official?: OfficialValidation;
  createdAt: string;
  paidAmount?: number;
  payments?: PaymentRecord[];
  mail?: { id?: string; provider: string; status: string; to?: string };
  // Set when a received invoice was sent back to the supplier.
  rejection?: { reason: string; at: string; userId: string; mailedTo?: string };
  // Payment link of the hosted edition: the hashed link code and the payments started through it.
  pay?: unknown;
  custom?: Record<string, string>;
  // Incoming only: the total the supplier wrote into the file.
  declaredGross?: number;
  // The file as it arrived (for example the PDF), kept unchanged in the archive.
  original?: OriginalFile;
  // Result of the second, independent checker, when it was asked for.
  second?: SecondOpinion;
  // ZUGFeRD only: whether the visible PDF page says the same as the data.
  compare?: CompareResult;
  // Where this document came from: an accepted quote, or the partial invoices of a final invoice.
  origin?: { kind: "quote" | "partials" | "time"; ids: string[]; label?: string };
  // Internal notes of the team. They are never sent and never part of the invoice.
  notes?: { at: string; userId: string; text: string; pinned?: boolean }[];
  // Mails written to the business partner from the record. Each one is also an entry in the archive chain.
  messages?: { at: string; userId: string; to: string; subject: string; text: string; seq: number }[];
  // What a person changed in a draft, old and new value.
  changes?: { at: string; seq: number; fields: FieldChange[] }[];
};

export type FieldChange = { field: "number" | "issueDate" | "dueDate" | "buyer" | "lines" | "gross"; from: string; to: string };

export type OriginalFile = { sha256: string; name: string; mime: string; size: number };
export type OriginalInput = { content: Buffer; name?: string; mime?: string };

export type QuoteRecord = {
  id: string;
  tenantId: string;
  number: string;
  status: "draft" | "sent" | "accepted";
  invoice: Invoice;
  createdAt: string;
  validUntil?: string;
};

export type RecurringRecord = {
  id: string;
  tenantId: string;
  name: string;
  intervalDays: number;
  nextDate: string;
  active: boolean;
  invoice: Invoice;
};

export type ReminderRecord = {
  id: string;
  tenantId: string;
  invoiceId: string;
  level: number;
  levelName: string;
  text: string;
  fee: number;
  createdAt: string;
  sentAt?: string;
};

export type InviteRecord = {
  id: string;
  tenantId: string;
  email: string;
  role: Role;
  tokenHash: string;
  expiresAt: string;
};

export type ApiKeyRecord = {
  id: string;
  tenantId: string;
  name: string;
  tokenHash: string;
  createdAt: string;
};

export type Branding = { productName?: string; color?: string };
export type WebhookRecord = { id: string; url: string; secret: string };
export type CompanyProfile = {
  street?: string;
  postcode?: string;
  city?: string;
  country?: string;
  vatId?: string;
  taxNumber?: string;
  email?: string;
  phone?: string;
  contactName?: string;
  peppolId?: string;
  retentionYears?: number;
  registerCourt?: string;
  registerNumber?: string;
  managingDirectors?: string;
  footer?: string;
  logo?: string;
};
export type ContactKind = "customer" | "supplier" | "both";
export type ContactStage = "lead" | "prospect" | "customer" | "inactive";
export type DealStage = "new" | "quote" | "negotiation" | "won" | "lost";
export type ActivityKind = "note" | "call" | "meeting" | "task";

export type Customer = {
  id: string;
  tenantId: string;
  name: string;
  street: string;
  postcode: string;
  city: string;
  country: string;
  email?: string;
  phone?: string;
  vatId?: string;
  buyerReference?: string;
  paymentTerms?: string;
  kind?: ContactKind;
  peppolId?: string;
  invoiceEmail?: string;
  creditLimit?: number;
  paymentDays?: number;
  // The e-invoice format this customer wants, and the price list that applies.
  profile?: string;
  priceListId?: string;
  stage?: ContactStage;
  custom?: Record<string, string>;
};

export type Deal = {
  id: string;
  tenantId: string;
  customerId: string;
  title: string;
  amount: number;
  stage: DealStage;
  expectedDate?: string;
  createdAt: string;
};

export type Activity = {
  id: string;
  tenantId: string;
  customerId: string;
  kind: ActivityKind;
  text: string;
  dueDate?: string;
  done: boolean;
  createdAt: string;
  userId: string;
  // Hosted edition: the invoice this step belongs to, who does it, and how it ended.
  invoiceId?: string;
  assigneeId?: string;
  doneAt?: string;
  feedback?: string;
};

export type Product = {
  id: string;
  tenantId: string;
  name: string;
  unit: string;
  netPrice: number;
  vatRate: number;
  sku?: string;
  vatCategory?: string;
  description?: string;
  custom?: Record<string, string>;
};

export type CustomFieldType = "text" | "number" | "date" | "select" | "currency";
export type CustomFieldObject = "invoice" | "contact" | "product";
export type CustomField = {
  id: string;
  tenantId: string;
  object: CustomFieldObject;
  label: string;
  name: string;
  type: CustomFieldType;
  options?: string[];
};
export type DunningStep = { days: number; name: string; fee: number };
export type DunningPolicy = { steps: DunningStep[]; createdAt: string };
export type ModuleFlags = {
  quotes: boolean;
  recurring: boolean;
  reminders: boolean;
  peppol: boolean;
};
export type SavedView = {
  id: string;
  name: string;
  filter: string;
  query: string;
  columns: string[];
};

// One data format serves both editions, so a company can move from the free edition to the hosted one.
// The free edition stores the fields of hosted features unchanged and never acts on them.
export type Tenant = {
  id: string;
  name: string;
  iban?: string;
  bic?: string;
  plan?: string;
  branding?: Branding;
  profile?: CompanyProfile;
  portalTokenHash?: string;
  webhooks?: WebhookRecord[];
  createdAt?: string;
  trialEndsAt?: string;
  customFields?: CustomField[];
  approvalLimit?: number;
  dunningPolicy?: DunningPolicy;
  modules?: ModuleFlags;
  savedViews?: SavedView[];
  profileEmailSince?: string;
  bank?: unknown;
  billing?: unknown;
  datev?: unknown;
  timeEntries?: TimeEntry[];
  priceLists?: PriceList[];
  purchaseOrders?: PurchaseOrder[];
};

// Hours worked for a customer, to be invoiced later.
export type TimeEntry = {
  id: string;
  date: string;
  customerId: string;
  description: string;
  hours: number;
  rate: number;
  userId?: string;
  invoiceId?: string;
};

// Prices for a group of customers: a general discount and fixed prices for single products.
export type PriceList = {
  id: string;
  name: string;
  discountPercent: number;
  prices: Record<string, number>;
};

// What was ordered from a supplier, to compare with the bill when it arrives.
export type PurchaseOrder = {
  id: string;
  number: string;
  supplier: string;
  date: string;
  lines: { name: string; quantity: number; netPrice: number }[];
  net: number;
  note?: string;
  createdAt: string;
};

export type OrderMatch = { number: string; orderId?: string; state: "matched" | "differs" | "unknown"; orderNet?: number; invoiceNet: number; difference?: number };
export type User = {
  id: string;
  tenantId: string;
  email: string;
  role: Role;
  passwordHash?: string;
  totpSecret?: string;
  totpEnabled?: boolean;
  createdAt?: string;
  // Set at sign-up when the server asks for a confirmed address, and removed by the link in the mail.
  emailPending?: boolean;
};
// One-time links from mails: a new password, the address confirmation, or an approval.
type ResetRecord = { tokenHash: string; userId: string; expiresAt: string; purpose?: "reset" | "confirm" | "approve"; invoiceId?: string };

// A hosted server sets REQUIRE_EMAIL_CONFIRMATION=1 so nobody can act under an address they do not own.
export function emailConfirmationRequired(): boolean {
  return setting("REQUIRE_EMAIL_CONFIRMATION") === "1";
}

// Nobody can follow a link that was never sent. While the server has no mail service, new addresses are
// marked as unconfirmed but nothing is blocked. The rule takes effect once mail works.
function emailConfirmationEnforced(): boolean {
  return emailConfirmationRequired() && defaultSendingStatus().ready;
}

// A refusal that is answered with its own status code instead of the general 400.
export class RefusedError extends Error {
  readonly httpStatus: number;
  constructor(message: string, httpStatus: number) {
    super(message);
    this.httpStatus = httpStatus;
  }
}

export type Snapshot = {
  tenants: Tenant[];
  users: User[];
  invoices: StoredInvoice[];
  customers: Customer[];
  products: Product[];
  deals?: Deal[];
  activities?: Activity[];
  quotes: QuoteRecord[];
  recurring: RecurringRecord[];
  reminders: ReminderRecord[];
  invites: InviteRecord[];
  apiKeys: ApiKeyRecord[];
  resets: ResetRecord[];
  chains: Record<string, ArchiveEntry[]>;
  // Older data kept archived files here. They now live in the blob store.
  archiveFiles?: Record<string, string>;
};

export type Usage = {
  plan: string;
  invoices: number;
  // null means no limit.
  invoiceLimit: number | null;
  users: number;
  seatLimit: number;
  sendingReady: boolean;
  paidUntil?: string;
  trialEndsAt?: string;
};

export class TenantStore {
  protected tenants = new Map<string, Tenant>();
  protected users = new Map<string, User>();
  protected invoices = new Map<string, StoredInvoice>();
  protected customers = new Map<string, Customer>();
  protected products = new Map<string, Product>();
  protected deals = new Map<string, Deal>();
  protected activities = new Map<string, Activity>();
  protected quotes = new Map<string, QuoteRecord>();
  protected recurring = new Map<string, RecurringRecord>();
  protected reminders = new Map<string, ReminderRecord>();
  protected invites = new Map<string, InviteRecord>();
  protected apiKeys = new Map<string, ApiKeyRecord>();
  protected resets = new Map<string, ResetRecord>();
  protected pendingTotp = new Map<string, string>();
  protected chains = new Map<string, ArchiveEntry[]>();
  protected reservedNumbers = new Set<string>();
  // The free edition serves one company with a small team. The hosted edition lifts both limits.
  protected companyLimit = 1;
  protected seatLimit = 3;
  protected readonly dataDir?: string;
  readonly blobs: BlobStore;
  onPersist?: () => void;
  // Set by the storage behind this store: where the data goes and whether the last save worked.
  storageStatus?: () => { kind: string; savedAt?: string; error?: string };

  constructor(dataDir?: string) {
    this.dataDir = dataDir;
    this.blobs = new BlobStore(dataDir ? path.join(dataDir, "blobs") : undefined);
    // The XML writers fetch attached files from here when an invoice only names them by hash.
    addAttachmentSource((sha) => this.blobs.get(sha));
    if (dataDir) this.load();
  }

  // The files this company attached to its own invoices, by hash. Only invoices count: there the hash was
  // worked out from the content on this server and not taken from the request.
  protected ownAttachmentHashes(tenantId: string): Set<string> {
    const hashes = new Set<string>();
    const collect = (list: InvoiceAttachment[] | undefined) => {
      for (const attachment of list ?? []) if (attachment.sha256) hashes.add(attachment.sha256);
    };
    for (const item of this.invoices.values()) if (item.tenantId === tenantId) collect(item.invoice.attachments);
    return hashes;
  }

  // Files are stored once for all companies, under the hash of their content. An invoice may name a file by its
  // hash alone only when this company attached that file before. Otherwise a hash would open another company's file.
  assertOwnAttachments(actor: Session, list: InvoiceAttachment[] | undefined) {
    const byHash = (Array.isArray(list) ? list : []).filter((attachment) => attachment && !attachment.data);
    if (!byHash.length) return;
    const own = this.ownAttachmentHashes(actor.tenantId);
    for (const attachment of byHash) {
      if (!attachment.sha256 || !own.has(attachment.sha256)) throw new Error(`Attachment ${attachment.name} has no content.`);
    }
  }

  // Moves attached files into the archive. The invoice keeps name, type, size and hash only.
  protected keepAttachments(actor: Session, list: InvoiceAttachment[] | undefined): InvoiceAttachment[] | undefined {
    if (!list?.length) return undefined;
    if (list.length > ATTACHMENT_MAX_COUNT) throw new Error(`At most ${ATTACHMENT_MAX_COUNT} attachments per invoice.`);
    this.assertOwnAttachments(actor, list);
    return list.map((attachment) => {
      if (!attachment.data) {
        if (!attachment.sha256 || !this.blobs.has(attachment.sha256)) throw new Error(`Attachment ${attachment.name} has no content.`);
        return { name: attachment.name, mime: attachment.mime, description: attachment.description, sha256: attachment.sha256, size: attachment.size ?? this.blobs.get(attachment.sha256)?.length };
      }
      const content = Buffer.from(attachment.data, "base64");
      if (!content.length) throw new Error(`Attachment ${attachment.name} is empty.`);
      if (content.length > ATTACHMENT_MAX_BYTES) throw new Error(`Attachment ${attachment.name} is larger than ${(ATTACHMENT_MAX_BYTES / 1_000_000).toFixed(1)} MB.`);
      return { name: attachment.name, mime: attachment.mime, description: attachment.description, sha256: this.blobs.put(content), size: content.length };
    });
  }

  getAttachment(actor: Session, invoiceId: string, index: number): { content: Buffer; name: string; mime: string } {
    const attachment = this.getInvoice(actor, invoiceId).invoice.attachments?.[index];
    const content = attachment?.sha256 ? this.blobs.get(attachment.sha256) : undefined;
    if (!attachment || !content) throw new Error("Attachment not found.");
    return { content, name: attachment.name, mime: attachment.mime };
  }

  // Several changes, one save at the end.
  protected holdPersist = false;
  protected batch<T>(work: () => T): T {
    this.holdPersist = true;
    try {
      return work();
    } finally {
      this.holdPersist = false;
      this.persist();
    }
  }

  // Contacts from a CSV file of another tool. A contact with the same VAT ID, or the same name and postcode, is updated.
  importContacts(actor: Session, csv: string, dryRun = false): ImportReport {
    this.requireRole(actor, ["owner", "creator"]);
    const { rows, report } = readContactRows(csv);
    const existing = this.listCustomers(actor);
    const key = (item: { name: string; postcode?: string; vatId?: string }) => (item.vatId ? `v:${item.vatId.replace(/\s+/g, "").toUpperCase()}` : `n:${item.name.trim().toLowerCase()}|${(item.postcode ?? "").trim()}`);
    const known = new Map(existing.map((item) => [key(item), item]));
    const apply = () => {
      for (const row of rows) {
        const match = known.get(key(row));
        if (match) report.updated += 1;
        else report.created += 1;
        if (!dryRun) {
          const saved = this.saveCustomer(actor, { ...(match ?? {}), ...defined(row), id: match?.id } as Omit<Customer, "id" | "tenantId"> & { id?: string });
          known.set(key(saved), saved);
        }
      }
    };
    if (dryRun) apply();
    else this.batch(apply);
    return report;
  }

  // Products from a CSV file. A product with the same article number, or the same name, is updated.
  importProducts(actor: Session, csv: string, dryRun = false): ImportReport {
    this.requireRole(actor, ["owner", "creator"]);
    const { rows, report } = readProductRows(csv);
    const key = (item: { name: string; sku?: string }) => (item.sku ? `s:${item.sku.trim().toLowerCase()}` : `n:${item.name.trim().toLowerCase()}`);
    const known = new Map(this.listProducts(actor).map((item) => [key(item), item]));
    const apply = () => {
      for (const row of rows) {
        const match = known.get(key(row));
        if (match) report.updated += 1;
        else report.created += 1;
        if (!dryRun) {
          const saved = this.saveProduct(actor, { ...(match ?? {}), ...defined(row), id: match?.id } as Omit<Product, "id" | "tenantId"> & { id?: string });
          known.set(key(saved), saved);
        }
      }
    };
    if (dryRun) apply();
    else this.batch(apply);
    return report;
  }

  // Hints for the start page. Today: the duty to issue e-invoices that starts in 2027 and 2028.
  notices(actor: Session): { id: string; level: "info" | "warning"; de: string; en: string }[] {
    const gaps = this.numberGaps(actor);
    const gapNotice = gaps.length
      ? [{
          id: "number-gap",
          level: "warning" as const,
          de: `In Ihren Rechnungsnummern fehlt etwas: ${gaps.map((gap) => `${gap.missing.slice(0, 5).join(", ")}${gap.missing.length > 5 ? " und weitere" : ""}`).join("; ")}. Rechnungsnummern müssen fortlaufend sein. Bitte prüfen, ob eine Rechnung fehlt, und den Grund festhalten.`,
          en: `Your invoice numbers have a gap: ${gaps.map((gap) => `${gap.missing.slice(0, 5).join(", ")}${gap.missing.length > 5 ? " and more" : ""}`).join("; ")}. Invoice numbers must be consecutive. Please check whether an invoice is missing and record the reason.`,
        }]
      : [];
    return [...gapNotice, ...this.dutyNotices(actor)];
  }

  // Numbers that are missing between the lowest and the highest invoice number of each series.
  numberGaps(actor: Session): { series: string; missing: string[] }[] {
    const series = new Map<string, { width: number; numbers: Set<number> }>();
    for (const item of this.listInvoices(actor)) {
      if (item.direction !== "outgoing") continue;
      const match = /^(.*?)(\d+)$/.exec(item.invoice.number ?? "");
      if (!match) continue;
      const entry = series.get(match[1]!) ?? { width: match[2]!.length, numbers: new Set<number>() };
      entry.numbers.add(Number(match[2]));
      series.set(match[1]!, entry);
    }
    const result: { series: string; missing: string[] }[] = [];
    for (const [prefix, entry] of series) {
      const sorted = [...entry.numbers].sort((a, b) => a - b);
      const missing: string[] = [];
      for (let index = 1; index < sorted.length && missing.length < 50; index += 1) {
        // A jump of more than 200 is a new numbering, not 200 lost invoices.
        if (sorted[index]! - sorted[index - 1]! > 200) continue;
        for (let number = sorted[index - 1]! + 1; number < sorted[index]! && missing.length < 50; number += 1) missing.push(`${prefix}${String(number).padStart(entry.width, "0")}`);
      }
      if (missing.length) result.push({ series: prefix, missing });
    }
    return result;
  }

  protected dutyNotices(actor: Session): { id: string; level: "info" | "warning"; de: string; en: string }[] {
    const today = new Date().toISOString().slice(0, 10);
    if (today >= "2028-01-01") return [];
    const turnover = this.listInvoices(actor)
      .filter((item) => item.direction === "outgoing" && ["approved", "sent", "partial", "paid"].includes(item.status) && (item.invoice.issueDate || "").startsWith("2026"))
      .reduce((sum, item) => sum + (documentKind(item.invoice) === "credit" ? -1 : 1) * invoiceTotals(item.invoice).net, 0);
    const amount = germanMoney(Math.round(turnover * 100) / 100);
    if (turnover > 800_000) {
      return [{
        id: "einvoice-2027",
        level: "warning",
        de: `Ihre Rechnungen in ${BRAND.name} für 2026 ergeben ${amount} Euro Umsatz. Über 800.000 Euro Gesamtumsatz 2026 müssen Rechnungen an inländische Unternehmen ab dem 1. Januar 2027 E-Rechnungen sein. Rechnungen aus diesem Programm sind es.`,
        en: `Your 2026 invoices here add up to ${amount} euros. Above 800,000 euros total turnover in 2026, invoices to German businesses must be e-invoices from 1 January 2027. Invoices from this tool are.`,
      }];
    }
    return [{
      id: "einvoice-2027",
      level: "info",
      de: `E-Rechnungspflicht: ab dem 1. Januar 2027 für Unternehmen mit mehr als 800.000 Euro Gesamtumsatz 2026, ab dem 1. Januar 2028 für alle. Hier erfasst für 2026: ${amount} Euro. Es zählt Ihr gesamter Umsatz, nicht nur der hier erfasste.`,
      en: `E-invoice duty: from 1 January 2027 for businesses with more than 800,000 euros total turnover in 2026, from 1 January 2028 for all. Recorded here for 2026: ${amount} euros. Your whole turnover counts, not only what is recorded here.`,
    }];
  }

  exportSnapshot(): Snapshot {
    return {
      tenants: [...this.tenants.values()],
      users: [...this.users.values()],
      invoices: [...this.invoices.values()],
      customers: [...this.customers.values()],
      products: [...this.products.values()],
      deals: [...this.deals.values()],
      activities: [...this.activities.values()],
      quotes: [...this.quotes.values()],
      recurring: [...this.recurring.values()],
      reminders: [...this.reminders.values()],
      invites: [...this.invites.values()],
      apiKeys: [...this.apiKeys.values()],
      resets: [...this.resets.values()],
      chains: Object.fromEntries(this.chains),
    };
  }

  importSnapshot(snapshot: unknown) {
    const data = snapshot as Snapshot;
    this.tenants.clear();
    this.users.clear();
    this.invoices.clear();
    this.customers.clear();
    this.products.clear();
    this.deals.clear();
    this.activities.clear();
    this.quotes.clear();
    this.recurring.clear();
    this.reminders.clear();
    this.invites.clear();
    this.apiKeys.clear();
    this.resets.clear();
    this.chains.clear();
    for (const tenant of data.tenants ?? []) this.tenants.set(tenant.id, tenant);
    for (const user of data.users ?? []) this.users.set(user.id, user);
    for (const invoice of data.invoices ?? []) this.invoices.set(invoice.id, invoice);
    for (const customer of data.customers ?? []) this.customers.set(customer.id, customer);
    for (const product of data.products ?? []) this.products.set(product.id, product);
    for (const deal of data.deals ?? []) this.deals.set(deal.id, deal);
    for (const activity of data.activities ?? []) this.activities.set(activity.id, activity);
    for (const quote of data.quotes ?? []) this.quotes.set(quote.id, quote);
    for (const item of data.recurring ?? []) this.recurring.set(item.id, item);
    for (const reminder of data.reminders ?? []) this.reminders.set(reminder.id, reminder);
    for (const invite of data.invites ?? []) this.invites.set(invite.id, invite);
    for (const key of data.apiKeys ?? []) this.apiKeys.set(key.id, key);
    for (const reset of data.resets ?? []) this.resets.set(reset.tokenHash, reset);
    for (const [tenantId, chain] of Object.entries(data.chains ?? {})) this.chains.set(tenantId, chain);
    for (const content of Object.values(data.archiveFiles ?? {})) this.blobs.put(content);
  }

  tenantCount(): number {
    return this.tenants.size;
  }

  signupOpen(): boolean {
    return this.tenants.size < this.companyLimit;
  }

  protected newTenantDefaults(): Partial<Tenant> {
    return {};
  }

  // Days of the free trial a new company gets; the free edition has none.
  trialLength(): number | undefined {
    return undefined;
  }

  createTenant(name: string, ownerEmail: string, password?: string): Session {
    if (!this.signupOpen()) throw new Error("Company sign-up is closed. Ask the company owner for an invitation.");
    if (this.tenants.size >= this.companyLimit) throw new Error("This edition serves one company.");
    if (!name?.trim()) throw new Error("Company name is required.");
    const email = cleanEmail(ownerEmail);
    if (password != null) assertPassword(password);
    this.assertEmailFree(email, undefined, true);
    const tenantId = randomUUID();
    const userId = randomUUID();
    const createdAt = new Date().toISOString();
    this.tenants.set(tenantId, { id: tenantId, name: name.trim(), createdAt, ...this.newTenantDefaults() });
    this.users.set(userId, {
      id: userId,
      tenantId,
      email,
      role: "owner",
      passwordHash: password ? hashPassword(password) : undefined,
      createdAt,
      emailPending: emailConfirmationRequired() ? true : undefined,
    });
    this.chains.set(tenantId, []);
    this.persist();
    return { userId, tenantId, role: "owner" };
  }

  login(email: string, password: string, totp?: string): Session {
    const user = [...this.users.values()].find((item) => item.email === email.toLowerCase());
    if (!user?.passwordHash || !verifyPassword(password, user.passwordHash)) {
      throw new Error("Email or password is wrong.");
    }
    if (user.totpEnabled) {
      if (!totp) throw new Error("Second factor required.");
      if (!user.totpSecret || !verifyTotp(user.totpSecret, totp)) throw new Error("The second-factor code is wrong.");
    }
    return { userId: user.id, tenantId: user.tenantId, role: user.role };
  }

  beginTotp(actor: Session) {
    const user = this.requireUser(actor.userId);
    const secret = createTotpSecret();
    this.pendingTotp.set(user.id, secret);
    return { secret, uri: totpUri(secret, user.email) };
  }

  confirmTotp(actor: Session, code: string) {
    const user = this.requireUser(actor.userId);
    const secret = this.pendingTotp.get(user.id);
    if (!secret || !verifyTotp(secret, code)) throw new Error("The second-factor code is wrong.");
    user.totpSecret = secret;
    user.totpEnabled = true;
    this.pendingTotp.delete(user.id);
    this.persist();
    return { enabled: true };
  }

  createInvite(actor: Session, email: string, role: Role) {
    this.requireRole(actor, ["owner"]);
    this.assertEmailConfirmed(actor);
    if (!["creator", "approver", "viewer"].includes(role)) throw new Error("Unknown role.");
    const clean = cleanEmail(email);
    this.assertEmailFree(clean, actor.tenantId, true);
    const token = randomBytes(24).toString("hex");
    const invite: InviteRecord = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      email: clean,
      role,
      tokenHash: hashToken(token),
      expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(),
    };
    this.invites.set(invite.id, invite);
    this.persist();
    return { token, email: invite.email, role: invite.role, expiresAt: invite.expiresAt };
  }

  acceptInvite(token: string, password: string): Session {
    const matches = tokenMatcher(token);
    const invite = [...this.invites.values()].find((item) => matches(item.tokenHash));
    if (!invite || invite.expiresAt < new Date().toISOString()) throw new Error("The invitation is invalid or expired.");
    assertPassword(password);
    this.assertEmailFree(invite.email, invite.tenantId, true);
    if (!this.inviteNeedsNoSeat(invite)) this.assertSeatAvailable({ userId: "", tenantId: invite.tenantId, role: "owner" });
    const userId = randomUUID();
    this.users.set(userId, {
      id: userId,
      tenantId: invite.tenantId,
      email: invite.email,
      role: invite.role,
      passwordHash: hashPassword(password),
      createdAt: new Date().toISOString(),
    });
    this.invites.delete(invite.id);
    this.persist();
    return { userId, tenantId: invite.tenantId, role: invite.role };
  }

  emailPending(actor: Session): boolean {
    return emailConfirmationEnforced() && this.users.get(actor.userId)?.emailPending === true;
  }

  // Sending mail, inviting people and similar steps wait until the address is confirmed.
  assertEmailConfirmed(actor: Session) {
    if (this.emailPending(actor)) throw new Error("Please confirm your email address first. We sent you a link.");
  }

  // A fresh link for the confirmation mail, valid for two days. Nothing is returned for a confirmed address.
  requestEmailConfirmation(userId: string): { token: string; email: string } | undefined {
    const user = this.users.get(userId);
    if (!user?.emailPending) return undefined;
    for (const [key, record] of this.resets) {
      if (record.purpose === "confirm" && record.userId === userId) this.resets.delete(key);
    }
    const token = randomBytes(24).toString("hex");
    this.resets.set(hashToken(token), {
      tokenHash: hashToken(token),
      userId,
      purpose: "confirm",
      expiresAt: new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString(),
    });
    this.persist();
    return { token, email: user.email };
  }

  confirmEmail(token: string) {
    const record = this.resets.get(hashToken(String(token ?? "")));
    if (!record || record.purpose !== "confirm" || record.expiresAt < new Date().toISOString()) {
      throw new Error("The confirmation link is invalid or expired.");
    }
    const user = this.requireUser(record.userId);
    user.emailPending = undefined;
    this.resets.delete(record.tokenHash);
    this.persist();
    return { ok: true, email: user.email };
  }

  requestPasswordReset(email: string) {
    const user = [...this.users.values()].find((item) => item.email === email.toLowerCase());
    if (!user) return { ok: true as const };
    const token = randomBytes(24).toString("hex");
    this.resets.set(hashToken(token), {
      tokenHash: hashToken(token),
      userId: user.id,
      expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    });
    this.persist();
    return { ok: true as const, token };
  }

  issuePasswordReset(actor: Session, userId: string) {
    this.requireRole(actor, ["owner"]);
    const user = this.users.get(userId);
    if (!user || user.tenantId !== actor.tenantId) throw new Error("User not found.");
    return this.requestPasswordReset(user.email);
  }

  resetPassword(token: string, password: string) {
    const reset = this.resets.get(hashToken(token));
    if (!reset || (reset.purpose ?? "reset") !== "reset" || reset.expiresAt < new Date().toISOString()) throw new Error("The reset link is invalid or expired.");
    assertPassword(password);
    const user = this.requireUser(reset.userId);
    user.passwordHash = hashPassword(password);
    this.resets.delete(reset.tokenHash);
    this.persist();
    return { ok: true, userId: user.id };
  }

  addUser(actor: Session, email: string, role: Role, password?: string): Session {
    this.requireRole(actor, ["owner"]);
    this.assertEmailConfirmed(actor);
    if (!["owner", "creator", "approver", "viewer"].includes(role)) throw new Error("Unknown role.");
    const clean = cleanEmail(email);
    if (password != null) assertPassword(password);
    this.assertEmailFree(clean, actor.tenantId, true);
    this.assertSeatAvailable(actor);
    const userId = randomUUID();
    this.users.set(userId, {
      id: userId,
      tenantId: actor.tenantId,
      email: clean,
      role,
      passwordHash: password ? hashPassword(password) : undefined,
      createdAt: new Date().toISOString(),
    });
    this.persist();
    return { userId, tenantId: actor.tenantId, role };
  }

  listUsers(actor: Session) {
    return [...this.users.values()]
      .filter((user) => user.tenantId === actor.tenantId)
      .map((user) => ({ id: user.id, email: user.email, role: user.role }));
  }

  setCompanyProfile(actor: Session, profile: CompanyProfile) {
    this.requireRole(actor, ["owner"]);
    const tenant = this.requireTenant(actor.tenantId);
    const clean: CompanyProfile = {};
    for (const key of PROFILE_TEXT_FIELDS) {
      const value = (profile as Record<string, unknown>)?.[key];
      if (typeof value === "string") clean[key] = value.trim().slice(0, 500);
    }
    if (clean.email != null) {
      clean.email = clean.email.toLowerCase();
      if (clean.email && clean.email !== (tenant.profile?.email ?? "")) {
        if (!EMAIL_PATTERN.test(clean.email)) throw new Error("The company email is invalid.");
        // An address that belongs to another company would hand over that company's incoming mail.
        this.assertEmailFree(clean.email, actor.tenantId);
        tenant.profileEmailSince = new Date().toISOString();
      }
    }
    if (clean.peppolId && clean.peppolId !== (tenant.profile?.peppolId ?? "")) {
      const wanted = clean.peppolId.toLowerCase();
      const taken = [...this.tenants.values()].some((item) => item.id !== tenant.id && item.profile?.peppolId?.trim().toLowerCase() === wanted);
      if (taken) throw new Error("This Peppol ID is already used by another company.");
    }
    tenant.profile = { ...tenant.profile, ...clean };
    this.persist();
    return tenant.profile;
  }

  protected assertEmailFree(email: string, ownTenantId?: string, newUser = false) {
    const userTaken = [...this.users.values()].some((user) => user.email === email && (newUser || user.tenantId !== ownTenantId));
    const profileTaken = [...this.tenants.values()].some((tenant) => tenant.id !== ownTenantId && tenant.profile?.email?.toLowerCase() === email);
    if (userTaken || profileTaken) throw new Error("This email is already in use.");
  }

  assertRole(actor: Session, roles: Role[]) {
    this.requireRole(actor, roles);
  }

  listCustomers(actor: Session, query = ""): Customer[] {
    const needle = query.trim().toLowerCase();
    return [...this.customers.values()].filter((customer) => {
      if (customer.tenantId !== actor.tenantId) return false;
      if (!needle) return true;
      return [customer.name, customer.city, customer.email, customer.vatId, customer.kind]
        .some((value) => value?.toLowerCase().includes(needle));
    });
  }

  saveCustomer(actor: Session, input: Omit<Customer, "id" | "tenantId"> & { id?: string }): Customer {
    this.requireRole(actor, ["owner", "creator"]);
    if (!input.name?.trim()) throw new Error("Customer name is required.");
    const existing = input.id ? this.customers.get(input.id) : undefined;
    if (input.id && (!existing || existing.tenantId !== actor.tenantId)) throw new Error("Customer not found.");
    const customer: Customer = {
      id: existing?.id ?? randomUUID(),
      tenantId: actor.tenantId,
      name: input.name.trim(),
      street: input.street ?? "",
      postcode: input.postcode ?? "",
      city: input.city ?? "",
      country: input.country || "DE",
      email: input.email,
      phone: input.phone,
      vatId: input.vatId,
      buyerReference: input.buyerReference,
      paymentTerms: input.paymentTerms,
      kind: input.kind === "supplier" || input.kind === "both" ? input.kind : "customer",
      peppolId: input.peppolId,
      invoiceEmail: input.invoiceEmail,
      creditLimit: input.creditLimit == null || input.creditLimit === ("" as unknown) ? undefined : Number(input.creditLimit),
      paymentDays: input.paymentDays == null || input.paymentDays === ("" as unknown) ? undefined : Number(input.paymentDays),
      profile: ["xrechnung", "en16931", "extended", "basic", "basicwl", "minimum"].includes(String(input.profile)) ? String(input.profile) : undefined,
      priceListId: input.priceListId && this.requireTenant(actor.tenantId).priceLists?.some((list) => list.id === input.priceListId) ? input.priceListId : undefined,
      stage: input.stage === "lead" || input.stage === "prospect" || input.stage === "inactive" ? input.stage : "customer",
      custom: cleanCustom(input.custom),
    };
    this.customers.set(customer.id, customer);
    this.persist();
    return customer;
  }

  listProducts(actor: Session, query = ""): Product[] {
    const needle = query.trim().toLowerCase();
    return [...this.products.values()].filter((product) => {
      if (product.tenantId !== actor.tenantId) return false;
      if (!needle) return true;
      return [product.name, product.sku, product.unit].some((value) => value?.toLowerCase().includes(needle));
    });
  }

  deleteCustomer(actor: Session, id: string) {
    this.requireRole(actor, ["owner", "creator"]);
    const existing = this.customers.get(id);
    if (!existing || existing.tenantId !== actor.tenantId) throw new Error("Contact not found.");
    this.customers.delete(id);
    for (const deal of [...this.deals.values()]) if (deal.customerId === id) this.deals.delete(deal.id);
    for (const activity of [...this.activities.values()]) if (activity.customerId === id) this.activities.delete(activity.id);
    this.persist();
    return { ok: true };
  }

  dashboard(actor: Session) {
    const invoices = this.listInvoices(actor);
    const today = new Date().toISOString().slice(0, 10);
    void today;
    const month = today.slice(0, 7);
    const outgoing = invoices.filter((item) => item.direction === "outgoing" && item.invoice.kind !== "credit");
    const billed = outgoing.filter((item) => ["approved", "sent", "partial", "paid"].includes(item.status));
    const monthRevenue = billed
      .filter((item) => (item.invoice.issueDate || "").startsWith(month))
      .reduce((sum, item) => sum + invoiceTotals(item.invoice).gross, 0);
    const months = Array.from({ length: 6 }, (_, index) => {
      const date = new Date();
      date.setDate(1);
      date.setMonth(date.getMonth() - (5 - index));
      const key = date.toISOString().slice(0, 7);
      const amount = billed
        .filter((item) => (item.invoice.issueDate || "").startsWith(key))
        .reduce((sum, item) => sum + invoiceTotals(item.invoice).gross, 0);
      return { month: key, amount };
    });
    const openByCustomer = new Map<string, number>();
    for (const item of outgoing) {
      if (!["approved", "sent", "partial"].includes(item.status)) continue;
      const name = item.invoice.buyer?.name || "Ohne Kunde";
      openByCustomer.set(name, (openByCustomer.get(name) || 0) + this.openAmount(item));
    }
    return {
      monthRevenue,
      months,
      openCustomers: [...openByCustomer.entries()]
        .map(([name, amount]) => ({ name, amount }))
        .sort((a, b) => b.amount - a.amount)
        .slice(0, 6),
      // The sales pipeline and tasks belong to the hosted edition. The start page shows them empty here.
      pipeline: [] as { stage: DealStage; count: number; amount: number }[],
      openDeals: 0,
      pipelineAmount: 0,
      dueTasks: 0,
      tasks: [] as (Activity & { customerName: string })[],
      leads: this.listCustomers(actor).filter((customer) => customer.stage === "lead" || customer.stage === "prospect").length,
      notices: this.notices(actor),
    };
  }

  deleteProduct(actor: Session, id: string) {
    this.requireRole(actor, ["owner", "creator"]);
    const existing = this.products.get(id);
    if (!existing || existing.tenantId !== actor.tenantId) throw new Error("Product not found.");
    this.products.delete(id);
    this.persist();
    return { ok: true };
  }

  rememberSupplier(actor: Session, seller: { name?: string; street?: string; postcode?: string; city?: string; country?: string; email?: string; vatId?: string }) {
    const name = seller.name?.trim();
    if (!name) return;
    const existing = this.listCustomers(actor).find((customer) => customer.name.toLowerCase() === name.toLowerCase());
    if (existing) {
      if (existing.kind === "customer") this.saveCustomer(actor, { ...existing, kind: "both" });
      return existing;
    }
    return this.saveCustomer(actor, {
      name,
      street: seller.street ?? "",
      postcode: seller.postcode ?? "",
      city: seller.city ?? "",
      country: seller.country || "DE",
      email: seller.email,
      vatId: seller.vatId,
      kind: "supplier",
    });
  }

  saveProduct(actor: Session, input: Omit<Product, "id" | "tenantId"> & { id?: string }): Product {
    this.requireRole(actor, ["owner", "creator"]);
    if (!input.name?.trim()) throw new Error("Product name is required.");
    const existing = input.id ? this.products.get(input.id) : undefined;
    if (input.id && (!existing || existing.tenantId !== actor.tenantId)) throw new Error("Product not found.");
    const product: Product = {
      id: existing?.id ?? randomUUID(),
      tenantId: actor.tenantId,
      name: input.name.trim(),
      unit: input.unit || "C62",
      netPrice: Number(input.netPrice ?? 0),
      vatRate: Number(input.vatRate ?? 19),
      sku: input.sku,
      vatCategory: input.vatCategory,
      description: input.description,
      custom: cleanCustom(input.custom),
    };
    this.products.set(product.id, product);
    this.persist();
    return product;
  }

  nextInvoiceNumber(actor: Session, kind: "invoice" | "credit" | "correction" | "quote" | "partial" = "invoice"): string {
    const year = new Date().getFullYear();
    const prefix = kind === "credit" ? `GS-${year}-` : kind === "correction" ? `KO-${year}-` : kind === "quote" ? `AN-${year}-` : kind === "partial" ? `AR-${year}-` : `RE-${year}-`;
    const numbers = kind === "quote"
      ? this.listQuotes(actor).map((item) => item.number)
      : this.listInvoices(actor).map((item) => item.invoice.number);
    const used = numbers
      .filter((number) => number.startsWith(prefix))
      .map((number) => Number(number.slice(prefix.length)))
      .filter((value) => Number.isFinite(value));
    const next = (used.length ? Math.max(...used) : 0) + 1;
    return `${prefix}${String(next).padStart(4, "0")}`;
  }

  setCompanyBank(actor: Session, iban: string, bic?: string) {
    this.requireRole(actor, ["owner"]);
    const tenant = this.requireTenant(actor.tenantId);
    tenant.iban = iban;
    tenant.bic = bic;
    this.persist();
    return tenant;
  }

  getCompany(actor: Session): Tenant {
    const tenant = this.requireTenant(actor.tenantId);
    // Bank connections hold access tokens. They never leave the server with the company record.
    const { portalTokenHash: _hidden, webhooks, bank: _bank, timeEntries: _time, priceLists: _lists, purchaseOrders: _orders, ...visible } = tenant;
    return { ...visible, webhooks: (webhooks ?? []).map((hook) => ({ id: hook.id, url: hook.url, secret: "" })) };
  }

  hasTenant(tenantId: string): boolean {
    return this.tenants.has(tenantId);
  }

  async saveInvoice(
    actor: Session,
    invoice: Invoice,
    xml: string,
    extra?: Partial<Pick<StoredInvoice, "status" | "direction" | "format">> & { original?: OriginalInput },
  ): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator"]);
    const direction = extra?.direction ?? "outgoing";
    if (direction === "outgoing") this.assertCompanyReady(actor);
    this.assertInvoiceCapacity(actor, direction);
    // The number is held while the checks run, so two requests at the same moment cannot both take it.
    const reservation = invoice.number
      ? `${actor.tenantId}|${direction}|${direction === "outgoing" ? "" : invoice.seller?.name ?? ""}|${invoice.number}`
      : undefined;
    if (invoice.number) {
      const duplicate = this.listInvoices(actor).some((item) =>
        item.direction === direction &&
        // A supplier may send a corrected invoice under the same number after we rejected the first one.
        item.status !== "rejected" &&
        item.invoice.number === invoice.number &&
        (direction === "outgoing" || item.invoice.seller.name === invoice.seller.name),
      );
      if (duplicate || (reservation && this.reservedNumbers.has(reservation))) {
        throw new Error("This invoice number already exists in this company.");
      }
    }
    if (reservation) this.reservedNumbers.add(reservation);
    try {
      return await this.storeNewInvoice(actor, invoice, xml, extra);
    } finally {
      if (reservation) this.reservedNumbers.delete(reservation);
    }
  }

  protected async storeNewInvoice(
    actor: Session,
    invoice: Invoice,
    xml: string,
    extra?: Partial<Pick<StoredInvoice, "status" | "direction" | "format">> & { original?: OriginalInput },
  ): Promise<StoredInvoice> {
    const prepared = normalizeInvoice(invoice);
    prepared.attachments = this.keepAttachments(actor, prepared.attachments);
    const stored: StoredInvoice = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      status: extra?.status ?? "draft",
      direction: extra?.direction ?? "outgoing",
      format: extra?.format ?? "cii",
      invoice: prepared,
      xml,
      findings: [],
      createdAt: new Date().toISOString(),
      paidAmount: 0,
      payments: [],
    };
    if (stored.direction === "incoming") stored.declaredGross = readDeclaredGross(xml);
    await this.applyChecks(actor, stored);
    this.invoices.set(stored.id, stored);
    this.archive(actor.tenantId, stored.id, "saved", xml, actor.userId);
    if (extra?.original) this.keepOriginal(actor, stored, extra.original);
    this.persist();
    return stored;
  }

  protected keepOriginal(actor: Session, stored: StoredInvoice, original: OriginalInput) {
    const entry = appendArchiveEntry(this.chainFor(actor.tenantId), {
      tenantId: actor.tenantId,
      invoiceId: stored.id,
      action: "original",
      file: original.content,
      userId: actor.userId,
    });
    this.blobs.put(original.content);
    stored.original = {
      sha256: entry.fileSha256,
      name: (original.name || "original").replace(/[^\w. -]+/g, "_").slice(0, 120),
      mime: original.mime || "application/octet-stream",
      size: original.content.length,
    };
  }

  originalFile(actor: Session, invoiceId: string) {
    const stored = this.getInvoice(actor, invoiceId);
    const content = stored.original ? this.blobs.get(stored.original.sha256) : undefined;
    if (!stored.original || !content) throw new Error("Original file not found.");
    return { ...stored.original, content };
  }

  savePending(actor: Session, sourceText: string, format: StoredInvoice["format"], original?: OriginalInput): StoredInvoice {
    this.requireRole(actor, ["owner", "creator"]);
    this.assertInvoiceCapacity(actor, "incoming");
    const stored: StoredInvoice = {
      id: randomUUID(),
      tenantId: actor.tenantId,
      status: "needs_confirmation",
      direction: "incoming",
      format,
      invoice: emptyInvoice(),
      xml: sourceText,
      findings: [],
      createdAt: new Date().toISOString(),
    };
    this.invoices.set(stored.id, stored);
    this.archive(actor.tenantId, stored.id, "received", sourceText, actor.userId);
    if (original) this.keepOriginal(actor, stored, original);
    this.persist();
    return stored;
  }

  async updateDraft(actor: Session, invoiceId: string, invoice: Invoice, xml: string): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.status !== "draft") throw new Error("Only a draft can be changed.");
    if (invoice.number) {
      const duplicate = this.listInvoices(actor).some(
        (item) => item.id !== invoiceId && item.direction === "outgoing" && item.invoice.number === invoice.number,
      );
      if (duplicate || this.reservedNumbers.has(`${actor.tenantId}|outgoing||${invoice.number}`)) {
        throw new Error("This invoice number already exists in this company.");
      }
    }
    const prepared = normalizeInvoice(invoice);
    prepared.attachments = this.keepAttachments(actor, prepared.attachments);
    const fields = changedFields(stored.invoice, prepared);
    stored.invoice = prepared;
    stored.xml = xml;
    await this.applyChecks(actor, stored);
    if (stored.status !== "draft") throw new Error("Only a draft can be changed.");
    this.archive(actor.tenantId, stored.id, "saved", xml, actor.userId);
    if (fields.length) {
      const seq = this.chainFor(actor.tenantId).at(-1)?.seq ?? -1;
      stored.changes = [...(stored.changes ?? []), { at: new Date().toISOString(), seq, fields }].slice(-200);
    }
    this.persist();
    return stored;
  }

  markPaid(actor: Session, invoiceId: string): StoredInvoice {
    const stored = this.getInvoice(actor, invoiceId);
    const open = this.openAmount(stored);
    return this.recordPayment(actor, invoiceId, open, "manual");
  }

  recordPayment(actor: Session, invoiceId: string, amount: number, source: string): StoredInvoice {
    this.requireRole(actor, ["owner", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (!["approved", "sent", "received", "partial"].includes(stored.status)) {
      throw new Error("Only an approved, sent or received invoice can be marked paid.");
    }
    const value = Math.round((Number(amount) + Number.EPSILON) * 100) / 100;
    if (!(value > 0)) throw new Error("The payment amount must be greater than zero.");
    const open = this.openAmount(stored);
    if (value - open > 0.009) throw new Error("The payment is higher than the open amount.");
    stored.payments = [...(stored.payments ?? []), { id: randomUUID(), amount: value, at: new Date().toISOString(), source }];
    stored.paidAmount = Math.round(((stored.paidAmount ?? 0) + value + Number.EPSILON) * 100) / 100;
    stored.status = this.openAmount(stored) <= 0.009 ? "paid" : "partial";
    this.archive(actor.tenantId, stored.id, stored.status === "paid" ? "paid" : "partial", stored.xml, actor.userId);
    this.persist();
    return stored;
  }

  // For a supplier invoice the amount in the file counts, not our own sum of its lines.
  grossOf(stored: StoredInvoice): number {
    if (stored.direction === "incoming" && stored.declaredGross != null) return stored.declaredGross;
    // What was paid before the invoice (partial invoices) is not open any more.
    return invoiceTotals(stored.invoice).payable;
  }

  // Sends a received invoice back: it leaves the open items and keeps the reason.
  rejectInvoice(actor: Session, invoiceId: string, reason: string, mailedTo?: string): StoredInvoice {
    this.requireRole(actor, ["owner", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.direction !== "incoming") throw new Error("Only a received invoice can be rejected.");
    if (!["received", "needs_confirmation", "rejected"].includes(stored.status)) {
      throw new Error("This invoice was already approved or paid and cannot be rejected.");
    }
    const text = String(reason ?? "").trim().slice(0, 1000);
    if (!text) throw new Error("Please give a reason for the rejection.");
    stored.status = "rejected";
    stored.rejection = { reason: text, at: new Date().toISOString(), userId: actor.userId, mailedTo };
    this.archive(actor.tenantId, stored.id, "rejected", JSON.stringify(stored.rejection), actor.userId);
    this.persist();
    return stored;
  }

  // The text that goes to the supplier: what is wrong, in plain words, and what we need.
  rejectionText(actor: Session, invoiceId: string, reason: string): { to?: string; subject: string; text: string } {
    const stored = this.getInvoice(actor, invoiceId);
    const company = this.getCompany(actor).name ?? "";
    const errors = stored.findings.filter((finding) => finding.severity === "error").slice(0, 15);
    const lines = [
      "Guten Tag,",
      "",
      `Ihre Rechnung ${stored.invoice.number || "(ohne Nummer)"}${stored.invoice.issueDate ? ` vom ${germanDate(stored.invoice.issueDate)}` : ""} können wir so nicht annehmen.`,
      "",
      `Grund: ${String(reason ?? "").trim()}`,
    ];
    if (errors.length) {
      lines.push("", "Die Prüfung der Datei hat diese Fehler gezeigt:");
      for (const finding of errors) lines.push(`- ${finding.id}: ${finding.de}`);
      const assessment = this.assessment(actor, invoiceId);
      const notes = repairNotes(assessment);
      if (notes.length) {
        lines.push("", "So lassen sich die Fehler beheben:");
        for (const note of notes) lines.push(`- ${note}`);
      }
      lines.push("", `Einordnung: ${assessment.de} ${assessment.consequenceDe}`);
    }
    lines.push("", "Bitte senden Sie uns eine berichtigte Rechnung.", "", "Mit freundlichen Grüßen", company);
    return {
      to: stored.invoice.seller.email || undefined,
      subject: `Rechnung ${stored.invoice.number} zurückgewiesen`,
      text: lines.join("\n"),
    };
  }

  // A final invoice after partial invoices: same buyer, and what was already paid on them is deducted.
  createFinalInvoice(actor: Session, partialIds: string[]): Invoice {
    this.requireRole(actor, ["owner", "creator"]);
    const partials = partialIds.map((id) => this.getInvoice(actor, id));
    if (!partials.length) throw new Error("Choose at least one partial invoice.");
    for (const item of partials) {
      if (item.direction !== "outgoing" || documentKind(item.invoice) !== "partial") throw new Error("Only your own partial invoices can go into a final invoice.");
      if (item.status === "draft") throw new Error(`Partial invoice ${item.invoice.number} is still a draft. Approve it first.`);
    }
    const first = partials[0].invoice;
    if (partials.some((item) => item.invoice.buyer.name !== first.buyer.name)) throw new Error("The partial invoices belong to different customers.");
    if (partials.some((item) => item.invoice.currency !== first.currency)) throw new Error("The partial invoices use different currencies.");
    const paid = partials.reduce((sum, item) => sum + (item.paidAmount ?? 0), 0);
    // Each payment is split into net and tax in the proportion of its partial invoice (§ 14 Abs. 5 UStG).
    const partialPayments = partials
      .filter((item) => (item.paidAmount ?? 0) > 0)
      .map((item) => {
        const totals = invoiceTotals(item.invoice);
        const gross = Math.round((item.paidAmount ?? 0) * 100) / 100;
        const net = totals.gross ? Math.round(((totals.net * gross) / totals.gross) * 100) / 100 : gross;
        return { number: item.invoice.number, date: item.invoice.issueDate, net, vat: Math.round((gross - net) * 100) / 100, gross };
      });
    const list = partialPayments.length
      ? partialPayments
          .map((item) => `${item.number} vom ${germanDate(item.date)}: netto ${germanMoney(item.net)}, USt ${germanMoney(item.vat)}, brutto ${germanMoney(item.gross)} ${first.currency} erhalten`)
          .join("; ")
      : "noch keine Zahlung erhalten";
    return normalizeInvoice({
      ...first,
      number: this.nextInvoiceNumber(actor, "invoice"),
      issueDate: new Date().toISOString().slice(0, 10),
      dueDate: undefined,
      kind: "invoice",
      typeCode: "380",
      precedingInvoiceNumber: undefined,
      precedingInvoiceDate: undefined,
      prepaidAmount: Math.round(paid * 100) / 100,
      partialPayments: partialPayments.length ? partialPayments : undefined,
      attachments: undefined,
      note: `Schlussrechnung. Abschlagsrechnungen: ${list}.`,
      lines: [{ id: "1", name: "", quantity: 1, unit: "C62", netPrice: 0, vatRate: first.lines[0]?.vatRate ?? 19, vatCategory: first.lines[0]?.vatCategory }],
    });
  }

  // Fills in what every outgoing invoice of this company needs from the company settings.
  completeSeller(actor: Session, invoice: Invoice): Invoice {
    const profile = this.requireTenant(actor.tenantId).profile ?? {};
    // Every invoice a user sends in passes here before it is written as XML or a PDF.
    this.assertOwnAttachments(actor, invoice?.attachments);
    if (!invoice?.seller) return invoice;
    return {
      ...invoice,
      seller: {
        ...invoice.seller,
        taxNumber: invoice.seller.taxNumber || profile.taxNumber || undefined,
        legalId: invoice.seller.legalId || profile.registerNumber || undefined,
      },
    };
  }

  openAmount(stored: StoredInvoice): number {
    const gross = this.grossOf(stored);
    return Math.max(0, Math.round((gross - (stored.paidAmount ?? 0) + Number.EPSILON) * 100) / 100);
  }

  listOpenItems(actor: Session) {
    return this.listInvoices(actor)
      .filter((item) => ["approved", "sent", "received", "partial"].includes(item.status))
      .map((item) => ({
        id: item.id,
        number: item.invoice.number,
        direction: item.direction,
        status: item.status,
        dueDate: item.invoice.dueDate,
        gross: this.grossOf(item),
        paidAmount: item.paidAmount ?? 0,
        openAmount: this.openAmount(item),
        party: item.direction === "incoming" ? item.invoice.seller.name : item.invoice.buyer.name,
      }));
  }

  recordMail(actor: Session, invoiceId: string, mail: StoredInvoice["mail"]) {
    const stored = this.getInvoice(actor, invoiceId);
    stored.mail = mail;
    this.persist();
    return stored;
  }

  async confirmInvoice(actor: Session, invoiceId: string, invoice: Invoice, xml: string): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.status !== "needs_confirmation") throw new Error("This invoice is not waiting for confirmation.");
    this.assertOwnAttachments(actor, invoice?.attachments);
    stored.invoice = normalizeInvoice(invoice);
    stored.xml = xml;
    await this.applyChecks(actor, stored);
    stored.status = stored.direction === "incoming" ? "received" : "draft";
    this.archive(actor.tenantId, stored.id, "confirmed", xml, actor.userId);
    this.persist();
    return stored;
  }

  async approveInvoice(actor: Session, invoiceId: string): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.status === "needs_confirmation") throw new Error("Confirm the invoice fields first.");
    const open = stored.direction === "outgoing" ? "draft" : "received";
    if (stored.status !== open) throw new Error("This invoice was already approved.");
    await this.applyChecks(actor, stored);
    if (stored.status !== open) throw new Error("This invoice was already approved.");
    if (hasErrors(stored.findings)) throw new Error("The invoice still has errors.");
    if (stored.direction === "outgoing" && stored.official && !stored.official.accepted) {
      throw new Error("The official validator rejected this invoice.");
    }
    this.beforeApprove(actor, stored);
    stored.status = "approved";
    this.archive(actor.tenantId, stored.id, "approved", stored.xml, actor.userId);
    this.persist();
    return stored;
  }

  // A place for extra approval rules. The free edition has none.
  protected beforeApprove(_actor: Session, _stored: StoredInvoice) {}

  async assertOutgoingAccepted(actor: Session, invoiceId: string): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.direction !== "outgoing") throw new Error("Only an outgoing invoice can be sent.");
    if (stored.status !== "approved" && stored.status !== "sent") {
      throw new Error("Only an approved invoice can be sent.");
    }
    await this.applyChecks(actor, stored);
    this.persist();
    if (hasErrors(stored.findings)) throw new Error("The invoice still has errors.");
    if (stored.direction === "outgoing" && stored.official && !stored.official.accepted) {
      throw new Error("The official validator rejected this invoice.");
    }
    return stored;
  }

  async markSent(actor: Session, invoiceId: string): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.direction !== "outgoing") throw new Error("Only an outgoing invoice can be sent.");
    if (stored.status !== "approved" && stored.status !== "sent") {
      throw new Error("Only an approved invoice can be sent.");
    }
    await this.applyChecks(actor, stored);
    if (stored.status !== "approved" && stored.status !== "sent") {
      throw new Error("Only an approved invoice can be sent.");
    }
    if (stored.direction === "outgoing" && stored.official && !stored.official.accepted) {
      throw new Error("The official validator rejected this invoice.");
    }
    stored.status = "sent";
    this.archive(actor.tenantId, stored.id, "sent", stored.xml, actor.userId);
    this.persist();
    return stored;
  }

  getInvoice(actor: Session, invoiceId: string): StoredInvoice {
    const stored = this.invoices.get(invoiceId);
    if (!stored || stored.tenantId !== actor.tenantId) {
      throw new Error("Invoice not found.");
    }
    return stored;
  }

  listInvoices(actor: Session): StoredInvoice[] {
    return [...this.invoices.values()].filter((invoice) => invoice.tenantId === actor.tenantId);
  }

  archiveExport(actor: Session) {
    const invoices = this.listInvoices(actor);
    const chain = this.chainFor(actor.tenantId);
    const files = this.archiveFilesFor(actor.tenantId);
    return {
      tenantId: actor.tenantId,
      verified: verifyArchive(chain, files),
      chain,
      invoices: invoices.map((invoice) => ({
        id: invoice.id,
        number: invoice.invoice.number,
        status: invoice.status,
        xml: invoice.xml,
      })),
      files: [...files.entries()].map(([seq, content]) =>
        looksBinary(content)
          ? { seq, content: content.toString("base64"), encoding: "base64" as const }
          : { seq, content: content.toString("utf8") },
      ),
    };
  }

  verifyTenantArchive(actor: Session) {
    return verifyArchive(this.chainFor(actor.tenantId), this.archiveFilesFor(actor.tenantId));
  }

  protected ruleContext(actor: Session, currentNumber: string, ignoreId?: string) {
    const invoices = this.listInvoices(actor).filter((item) => item.id !== ignoreId);
    const knownIbans: Record<string, string> = {};
    for (const item of invoices) {
      if (item.invoice.iban) knownIbans[item.invoice.seller.name] = item.invoice.iban.replace(/\s+/g, "").toUpperCase();
    }
    return {
      existingNumbers: invoices.map((item) => item.invoice.number),
      knownIbans,
    };
  }

  listQuotes(actor: Session): QuoteRecord[] {
    return [...this.quotes.values()].filter((quote) => quote.tenantId === actor.tenantId);
  }

  saveQuote(actor: Session, invoice: Invoice, id?: string, validUntil?: string): QuoteRecord {
    this.requireRole(actor, ["owner", "creator"]);
    const existing = id ? this.quotes.get(id) : undefined;
    if (id && (!existing || existing.tenantId !== actor.tenantId)) throw new Error("Quote not found.");
    this.assertOwnAttachments(actor, invoice?.attachments);
    const quote: QuoteRecord = {
      id: existing?.id ?? randomUUID(),
      tenantId: actor.tenantId,
      number: invoice.number || existing?.number || this.nextInvoiceNumber(actor, "quote"),
      status: existing?.status ?? "draft",
      invoice: normalizeInvoice({ ...invoice, number: invoice.number || existing?.number || this.nextInvoiceNumber(actor, "quote") }),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
      validUntil: validUntil || existing?.validUntil,
    };
    quote.invoice.number = quote.number;
    this.quotes.set(quote.id, quote);
    this.persist();
    return quote;
  }

  async acceptQuote(actor: Session, id: string, xml: string): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator"]);
    const quote = this.quotes.get(id);
    if (!quote || quote.tenantId !== actor.tenantId) throw new Error("Quote not found.");
    if (quote.status === "accepted") throw new Error("This quote was already accepted.");
    quote.status = "accepted";
    const invoice = { ...quote.invoice, number: this.nextInvoiceNumber(actor, "invoice"), kind: "invoice" as const, typeCode: "380" };
    const saved = await this.saveInvoice(actor, invoice, xml || writeInvoiceXml(invoice, "cii"), { status: "draft", direction: "outgoing" });
    saved.origin = { kind: "quote", ids: [quote.id], label: quote.invoice.number };
    this.persist();
    return saved;
  }

  setRetention(actor: Session, years: number) {
    this.requireRole(actor, ["owner"]);
    const tenant = this.requireTenant(actor.tenantId);
    // Invoices must be kept for eight years (§ 14b UStG). A shorter period is not offered.
    tenant.profile = { ...tenant.profile, retentionYears: Math.min(Math.max(MIN_RETENTION_YEARS, Math.round(years) || MIN_RETENTION_YEARS), 30) };
    this.persist();
    return { retentionYears: tenant.profile.retentionYears };
  }

  tenantBackup(actor: Session) {
    this.requireRole(actor, ["owner"]);
    return {
      exportedAt: new Date().toISOString(),
      company: this.getCompany(actor),
      users: this.listUsers(actor),
      invoices: this.listInvoices(actor),
      customers: this.listCustomers(actor),
      products: this.listProducts(actor),
      quotes: this.listQuotes(actor),
      recurring: [...this.recurring.values()].filter((item) => item.tenantId === actor.tenantId),
      reminders: [...this.reminders.values()].filter((item) => item.tenantId === actor.tenantId),
      deals: [...this.deals.values()].filter((item) => item.tenantId === actor.tenantId),
      activities: [...this.activities.values()].filter((item) => item.tenantId === actor.tenantId),
      archive: this.archiveExport(actor),
    };
  }

  // Findings that only a larger edition adds, for example warnings from the payment history.
  protected extraFindings(actor: Session, stored: StoredInvoice): Finding[] {
    if (stored.direction === "outgoing" && (stored.invoice.currency || "EUR") !== "EUR" && !stored.invoice.exchangeRate) {
      return [{ id: "FX-RATE", severity: "warning", de: `Die Rechnung lautet auf ${stored.invoice.currency}. Ohne Wechselkurs zählt sie in der Auswertung eins zu eins als Euro.`, en: `The invoice is in ${stored.invoice.currency}. Without an exchange rate the reports count it one to one as euro.` }];
    }
    const match = this.orderMatch(actor, stored);
    if (match?.state === "differs") {
      return [{ id: "PO-AMOUNT", severity: "warning", de: `Zur Bestellung ${match.number} sind jetzt ${germanMoney(match.difference ?? 0)} Euro netto mehr berechnet als bestellt (bestellt ${germanMoney(match.orderNet ?? 0)} Euro).`, en: `For purchase order ${match.number}, ${(match.difference ?? 0).toFixed(2)} euros net more are billed than ordered (ordered ${(match.orderNet ?? 0).toFixed(2)} euros).` }];
    }
    if (match?.state === "unknown") {
      return [{ id: "PO-UNKNOWN", severity: "warning", de: `Die Rechnung nennt die Bestellung ${match.number}. Eine Bestellung mit dieser Nummer ist nicht erfasst.`, en: `The invoice names purchase order ${match.number}. No purchase order with this number is on record.` }];
    }
    return [];
  }

  createFollowUp(actor: Session, invoiceId: string, kind: "credit" | "correction"): Invoice {
    this.requireRole(actor, ["owner", "creator"]);
    const stored = this.getInvoice(actor, invoiceId);
    return normalizeInvoice({
      ...stored.invoice,
      number: this.nextInvoiceNumber(actor, kind),
      issueDate: new Date().toISOString().slice(0, 10),
      kind,
      typeCode: kind === "credit" ? "381" : "384",
      precedingInvoiceNumber: stored.invoice.number,
      precedingInvoiceDate: stored.invoice.issueDate,
    });
  }

  protected async applyChecks(actor: Session, stored: StoredInvoice) {
    const own = checkInvoice(stored.invoice, this.ruleContext(actor, stored.invoice.number, stored.id));
    if (!stored.xml.includes("<")) {
      stored.findings = [...own, ...this.extraFindings(actor, stored)];
      stored.official = undefined;
      return;
    }
    const official = await validateOfficialXml(stored.xml);
    stored.official = official;
    stored.findings = [...own, ...official.findings, ...this.extraFindings(actor, stored)];
    if (stored.direction === "incoming" && stored.declaredGross != null) {
      const computed = invoiceTotals(stored.invoice).gross;
      if (Math.abs(computed - stored.declaredGross) > 0.01) {
        stored.findings.push({
          id: "TOTAL-DIFF",
          severity: "warning",
          de: `Der Rechnungsbetrag ${stored.declaredGross.toFixed(2)} weicht von der Summe der Positionen ${computed.toFixed(2)} ab (Zu- oder Abschläge). Offene Posten und Zahlungen nutzen den Rechnungsbetrag.`,
          en: `The invoice total ${stored.declaredGross.toFixed(2)} differs from the sum of the lines ${computed.toFixed(2)} (charges or allowances). Open items and payments use the invoice total.`,
        });
      }
    }
  }

  protected archive(tenantId: string, invoiceId: string, action: string, file: string, userId?: string) {
    appendArchiveEntry(this.chainFor(tenantId), { tenantId, invoiceId, action, file, userId });
    this.blobs.put(file);
  }

  protected archiveFilesFor(tenantId: string): Map<number, Buffer> {
    const files = new Map<number, Buffer>();
    for (const entry of this.chainFor(tenantId)) {
      const content = this.blobs.get(entry.fileSha256);
      if (content != null) files.set(entry.seq, content);
    }
    return files;
  }

  protected chainFor(tenantId: string): ArchiveEntry[] {
    const chain = this.chains.get(tenantId) ?? [];
    this.chains.set(tenantId, chain);
    return chain;
  }

  setupStatus(actor: Session) {
    const tenant = this.requireTenant(actor.tenantId);
    const profile = tenant.profile ?? {};
    const sendingReady = Boolean(setting("RESEND_API_KEY") || setting("SMTP_HOST"));
    const steps = [
      { id: "address", label: "Firmenanschrift", done: Boolean(profile.street && profile.postcode && profile.city && profile.country) },
      { id: "tax", label: "USt-IdNr. oder Steuernummer", done: Boolean(profile.vatId || profile.taxNumber) },
      { id: "bank", label: "IBAN", done: Boolean(tenant.iban) },
      { id: "legal", label: "Register und Geschäftsführung", done: Boolean(profile.registerCourt && profile.registerNumber && profile.managingDirectors) },
      { id: "logo", label: "Logo", done: Boolean(profile.logo) },
      { id: "sending", label: "Standardversand", done: sendingReady },
    ];
    const requiredDone = steps.filter((step) => ["address", "tax", "bank"].includes(step.id)).every((step) => step.done);
    return { ready: requiredDone, steps };
  }

  usage(actor: Session): Usage {
    return {
      plan: "community",
      invoices: this.listInvoices(actor).length,
      invoiceLimit: null,
      users: this.listUsers(actor).length,
      seatLimit: this.seatLimit,
      sendingReady: Boolean(setting("RESEND_API_KEY") || setting("SMTP_HOST")),
    };
  }

  documentInfo(actor: Session) {
    const tenant = this.requireTenant(actor.tenantId);
    const profile = tenant.profile ?? {};
    return {
      logo: profile.logo,
      footer: profile.footer,
      registerCourt: profile.registerCourt,
      registerNumber: profile.registerNumber,
      managingDirectors: profile.managingDirectors,
      taxNumber: profile.taxNumber,
    };
  }

  setLogo(actor: Session, logo: string) {
    this.requireRole(actor, ["owner"]);
    if (!logo.startsWith("data:image/png;base64,") && !logo.startsWith("data:image/jpeg;base64,")) {
      throw new Error("The logo must be a PNG or JPEG image.");
    }
    if (logo.length > 180000) throw new Error("The logo file is too large.");
    const tenant = this.requireTenant(actor.tenantId);
    tenant.profile = { ...tenant.profile, logo };
    this.persist();
    return { ok: true };
  }

  listAudit(actor: Session) {
    this.requireRole(actor, ["owner", "approver"]);
    const users = new Map(this.listUsers(actor).map((user) => [user.id, user.email]));
    return this.chainFor(actor.tenantId).map((entry) => ({
      seq: entry.seq,
      at: entry.at,
      action: entry.action,
      invoiceId: entry.invoiceId,
      user: entry.userId ? users.get(entry.userId) ?? entry.userId : "",
    }));
  }

  sendQuote(actor: Session, id: string) {
    this.requireRole(actor, ["owner", "creator"]);
    const quote = this.quotes.get(id);
    if (!quote || quote.tenantId !== actor.tenantId) throw new Error("Quote not found.");
    if (quote.status === "accepted") throw new Error("This quote was already accepted.");
    quote.status = "sent";
    this.persist();
    return quote;
  }

  protected assertCompanyReady(actor: Session) {
    if (!this.setupStatus(actor).ready) {
      throw new Error("Save the company address, tax number and IBAN before creating an invoice.");
    }
  }

  protected assertInvoiceCapacity(actor: Session, _direction: "outgoing" | "incoming" = "outgoing") {
    const usage = this.usage(actor);
    if (usage.invoiceLimit != null && usage.invoices >= usage.invoiceLimit) throw new Error("The invoice limit for this plan is reached.");
  }

  // An add-on can invite people who do not take a seat. The free edition has none.
  protected inviteNeedsNoSeat(_invite: InviteRecord): boolean {
    return false;
  }

  protected assertSeatAvailable(actor: Session) {
    const usage = this.usage(actor);
    if (usage.users >= usage.seatLimit) throw new Error("The user limit for this edition is reached.");
  }

  invoiceReadiness(actor: Session, invoiceId: string) {
    const stored = this.getInvoice(actor, invoiceId);
    const items = invoiceReadiness(stored.invoice, this.requireTenant(actor.tenantId).profile?.taxNumber);
    return { ready: items.every((item) => item.done), items };
  }

  invoiceHistory(actor: Session, invoiceId: string) {
    this.getInvoice(actor, invoiceId);
    const users = new Map(this.listUsers(actor).map((user) => [user.id, user.email]));
    return this.chainFor(actor.tenantId)
      .filter((entry) => entry.invoiceId === invoiceId)
      .map((entry) => ({
        at: entry.at,
        action: entry.action,
        user: entry.userId ? users.get(entry.userId) ?? "" : "",
      }));
  }

  // Every finding of this invoice, sorted into the three error kinds, with the consequence and the repair.
  assessment(actor: Session, invoiceId: string): Assessment & { checkedAt: string; second?: SecondOpinion; compare?: CompareResult } {
    const stored = this.getInvoice(actor, invoiceId);
    const officialKeys = new Set((stored.official?.findings ?? []).map((finding) => `${finding.id}|${finding.de}`));
    const own = stored.findings.filter((finding) => !officialKeys.has(`${finding.id}|${finding.de}`));
    const result = assess([
      { source: "official", findings: stored.official?.findings ?? [] },
      { source: "own", findings: own },
      { source: "compare", findings: stored.compare?.findings ?? [] },
      { source: "second", findings: stored.second?.findings ?? [] },
    ]);
    return { ...result, checkedAt: stored.official?.checkedAt ?? stored.createdAt, second: stored.second, compare: stored.compare };
  }

  // Checks what is in the entry form right now, without saving anything. Used for the check light.
  async checkDraft(actor: Session, invoice: Invoice, ignoreId?: string, official = false): Promise<Assessment> {
    const prepared = normalizeInvoice(this.completeSeller(actor, invoice));
    const own = checkInvoice(prepared, this.ruleContext(actor, prepared.number, ignoreId));
    if (!official || hasErrors(own)) return assess([{ source: "own", findings: own }]);
    const result = await validateOfficialXml(writeInvoiceXml(prepared, prepared.profile === "xrechnung" ? "ubl" : "cii"));
    return assess([{ source: "official", findings: result.findings }, { source: "own", findings: own }]);
  }

  noteCompare(actor: Session, invoiceId: string, compare: CompareResult) {
    const stored = this.getInvoice(actor, invoiceId);
    stored.compare = compare;
    this.persist();
  }

  // Asks the second checker about the file as it arrived (the PDF if there is one, else the XML).
  async secondOpinionFor(actor: Session, invoiceId: string): Promise<SecondOpinion> {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    if (!stored.xml.includes("<")) throw new Error("This invoice has no XML to check.");
    const original = stored.original?.mime === "application/pdf" ? this.blobs.get(stored.original.sha256) : undefined;
    const result = await secondOpinion(original ?? stored.xml, original ? "pdf" : "xml");
    stored.second = result;
    this.archive(actor.tenantId, stored.id, "second-check", JSON.stringify({ tool: result.tool, version: result.version, valid: result.valid }), actor.userId);
    this.persist();
    return result;
  }

  certificateData(actor: Session, invoiceId: string, language: "de" | "en" = "de"): CertificateData {
    const stored = this.getInvoice(actor, invoiceId);
    if (!stored.xml.includes("<")) throw new Error("A certificate needs an invoice with XML.");
    const versions = validatorVersions();
    const assessment = this.assessment(actor, invoiceId);
    const chain = this.chainFor(actor.tenantId).filter((entry) => entry.invoiceId === invoiceId);
    return {
      company: this.getCompany(actor).name ?? "",
      direction: stored.direction,
      number: stored.invoice.number ?? "",
      issueDate: stored.invoice.issueDate ? (language === "de" ? germanDate(stored.invoice.issueDate) : stored.invoice.issueDate) : "",
      seller: stored.invoice.seller?.name ?? "",
      buyer: stored.invoice.buyer?.name ?? "",
      gross: `${this.grossOf(stored).toFixed(2)} ${stored.invoice.currency ?? "EUR"}`,
      fileSha256: stored.original?.sha256 ?? createHash("sha256").update(stored.xml).digest("hex"),
      fileName: stored.original?.name,
      checkedAt: assessment.checkedAt,
      validator: versions.validator,
      rules: versions.rules,
      rulesRelease: versions.rulesRelease,
      scenario: stored.official?.scenario,
      second: stored.second ? { tool: stored.second.tool, version: stored.second.version, valid: stored.second.valid, checkedAt: stored.second.checkedAt } : undefined,
      compare: stored.compare ? { readable: stored.compare.readable, checked: stored.compare.checked.length, differing: stored.compare.checked.filter((item) => !item.found).length } : undefined,
      assessment,
      chain: chain.map((entry) => ({ at: entry.at, action: entry.action, hash: entry.hash })),
      language,
    };
  }

  // The record page: where the document stands, what happened with proof, what comes next and what belongs to it.
  timeline(actor: Session, invoiceId: string) {
    const stored = this.getInvoice(actor, invoiceId);
    const users = new Map(this.listUsers(actor).map((user) => [user.id, user.email]));
    const messages = new Map((stored.messages ?? []).map((message) => [message.seq, message]));
    const changes = new Map((stored.changes ?? []).map((change) => [change.seq, change.fields]));
    const events: TimelineEvent[] = this.chainFor(actor.tenantId)
      .filter((entry) => entry.invoiceId === invoiceId)
      .map((entry) => {
        const message = entry.action === "message" ? messages.get(entry.seq) : undefined;
        return {
          at: entry.at,
          action: entry.action,
          user: entry.userId ? users.get(entry.userId) ?? "" : "",
          proof: entry.hash.slice(0, 16),
          seq: entry.seq,
          ...(message ? { text: message.text, subject: message.subject, to: message.to } : {}),
          ...(changes.has(entry.seq) ? { fields: changes.get(entry.seq) } : {}),
        };
      });
    for (const payment of stored.payments ?? []) {
      events.push({ at: payment.at, action: `payment:${payment.source}:${payment.amount.toFixed(2)}`, user: "", proof: "", seq: -1 });
    }
    for (const note of stored.notes ?? []) {
      events.push({ at: note.at, action: "note", user: users.get(note.userId) ?? "", proof: "", seq: -1, text: note.text, pinned: Boolean(note.pinned) });
    }
    events.sort((a, b) => a.at.localeCompare(b.at));
    const outgoing = stored.direction === "outgoing";
    const order = outgoing ? ["draft", "approved", "sent", "paid"] : ["received", "approved", "paid"];
    const position = stored.status === "partial" ? order.indexOf(outgoing ? "sent" : "approved") : stored.status === "needs_confirmation" ? -1 : order.indexOf(stored.status);
    const steps = order.map((id, index) => ({ id, done: position > index || (stored.status === "paid" && index === order.length - 1), current: position === index && stored.status !== "paid" }));
    const errors = hasErrors(stored.findings);
    let next: { id: string; de: string; en: string };
    if (stored.status === "needs_confirmation") next = { id: "confirm", de: "Felder prüfen und bestätigen", en: "Check and confirm the fields" };
    else if (stored.status === "rejected") next = { id: "wait", de: "Auf die berichtigte Rechnung warten", en: "Wait for the corrected invoice" };
    else if (stored.status === "paid") next = { id: "done", de: "Erledigt", en: "Done" };
    else if (outgoing && stored.status === "draft") next = errors ? { id: "fix", de: "Fehler beheben", en: "Fix the errors" } : { id: "approve", de: "Freigeben", en: "Approve" };
    else if (outgoing && stored.status === "approved") next = { id: "send", de: "Senden", en: "Send" };
    else if (outgoing) next = { id: "payment", de: "Zahlung erfassen", en: "Record the payment" };
    else if (stored.status === "received") next = errors ? { id: "reject", de: "Zurückweisen oder beim Lieferanten klären", en: "Reject or clarify with the supplier" } : { id: "approve", de: "Freigeben", en: "Approve" };
    else next = { id: "payment", de: "Bezahlen und Zahlung erfassen", en: "Pay and record the payment" };

    const all = this.listInvoices(actor);
    const brief = (item: StoredInvoice, relation: string) => ({ id: item.id, number: item.invoice.number ?? "", status: item.status, relation, kind: documentKind(item.invoice) });
    const related: { id: string; number: string; status: string; relation: string; kind: string }[] = [];
    if (stored.invoice.precedingInvoiceNumber) {
      const before = all.find((item) => item.direction === stored.direction && item.invoice.number === stored.invoice.precedingInvoiceNumber);
      if (before) related.push(brief(before, "original"));
    }
    if (stored.invoice.number) {
      for (const item of all) {
        if (item.id !== stored.id && item.direction === stored.direction && item.invoice.precedingInvoiceNumber === stored.invoice.number) related.push(brief(item, "follow-up"));
      }
    }
    for (const partial of stored.invoice.partialPayments ?? []) {
      const found = all.find((item) => item.direction === stored.direction && item.invoice.number === partial.number);
      if (found) related.push(brief(found, "partial"));
    }
    if (stored.invoice.number && documentKind(stored.invoice) === "partial") {
      for (const item of all) {
        if ((item.invoice.partialPayments ?? []).some((partial) => partial.number === stored.invoice.number)) related.push(brief(item, "final"));
      }
    }
    return { status: stored.status, direction: stored.direction, steps, next, events, related, origin: stored.origin, order: this.orderMatch(actor, stored) };
  }

  // ---- Notes on a document
  addNote(actor: Session, invoiceId: string, text: string) {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    const clean = String(text ?? "").trim().slice(0, 2000);
    if (!clean) throw new Error("A note needs text.");
    const stored = this.getInvoice(actor, invoiceId);
    stored.notes = [...(stored.notes ?? []), { at: new Date().toISOString(), userId: actor.userId, text: clean }].slice(-200);
    this.persist();
    return stored.notes;
  }

  // A pinned note stays at the top of the record.
  pinNote(actor: Session, invoiceId: string, at: string, pinned: boolean) {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    const stored = this.getInvoice(actor, invoiceId);
    const note = (stored.notes ?? []).find((entry) => entry.at === at);
    if (!note) throw new Error("Note not found.");
    note.pinned = pinned || undefined;
    this.persist();
    return stored.notes;
  }

  // ---- Mails to the business partner, written on the record
  // The address always comes from the invoice, never from the request: an account must not become a mail cannon.
  messageDraft(actor: Session, invoiceId: string, subject: string, text: string) {
    this.requireRole(actor, ["owner", "creator", "approver"]);
    this.assertEmailConfirmed(actor);
    const stored = this.getInvoice(actor, invoiceId);
    if (stored.direction === "outgoing" && stored.status === "draft") throw new Error("Approve the invoice before writing to the customer.");
    const partner = stored.direction === "incoming" ? stored.invoice.seller : stored.invoice.buyer;
    const to = String(partner?.email ?? "").trim();
    if (!to) throw new Error("The invoice names no email address of the business partner.");
    const cleanText = String(text ?? "").trim().slice(0, 5000);
    if (!cleanText) throw new Error("A message needs text.");
    const cleanSubject = String(subject ?? "").replace(/[\r\n]+/g, " ").trim().slice(0, 200) || `Rechnung ${stored.invoice.number ?? ""}`.trim();
    const today = new Date().toISOString().slice(0, 10);
    const sentToday = this.listInvoices(actor).reduce((sum, item) => sum + (item.messages ?? []).filter((message) => message.at.startsWith(today)).length, 0);
    if (sentToday >= 50) throw new Error("The daily limit of 50 messages is reached.");
    const tenant = this.requireTenant(actor.tenantId);
    const reply = tenant.profile?.email || this.users.get(actor.userId)?.email;
    return { to, subject: cleanSubject, text: cleanText, company: tenant.name, replyTo: reply };
  }

  recordMessage(actor: Session, invoiceId: string, message: { to: string; subject: string; text: string }) {
    const stored = this.getInvoice(actor, invoiceId);
    this.archive(actor.tenantId, stored.id, "message", `To: ${message.to}\nSubject: ${message.subject}\n\n${message.text}`, actor.userId);
    const entry = this.chainFor(actor.tenantId).at(-1)!;
    stored.messages = [...(stored.messages ?? []), { at: entry.at, userId: actor.userId, to: message.to, subject: message.subject, text: message.text, seq: entry.seq }];
    this.persist();
    return stored.messages;
  }

  // ---- The receiving side at a glance
  inbox(actor: Session) {
    const incoming = this.listInvoices(actor).filter((item) => item.direction === "incoming");
    const brief = (item: StoredInvoice) => ({ id: item.id, number: item.invoice.number ?? "", supplier: item.invoice.seller?.name ?? "", gross: this.grossOf(item), dueDate: item.invoice.dueDate, status: item.status, createdAt: item.createdAt });
    const groups = {
      confirm: incoming.filter((item) => item.status === "needs_confirmation"),
      check: incoming.filter((item) => item.status === "received" && hasErrors(item.findings)),
      approve: incoming.filter((item) => item.status === "received" && !hasErrors(item.findings)),
      pay: incoming.filter((item) => item.status === "approved" || item.status === "partial"),
      rejected: incoming.filter((item) => item.status === "rejected"),
    };
    const today = new Date().toISOString().slice(0, 10);
    return {
      counts: Object.fromEntries(Object.entries(groups).map(([key, list]) => [key, list.length])) as Record<keyof typeof groups, number>,
      overdue: groups.pay.filter((item) => item.invoice.dueDate && item.invoice.dueDate < today).length,
      toPay: Math.round(groups.pay.reduce((sum, item) => sum + this.grossOf(item) - (item.payments ?? []).reduce((paid, payment) => paid + payment.amount, 0), 0) * 100) / 100,
      groups: Object.fromEntries(Object.entries(groups).map(([key, list]) => [key, list.sort((a, b) => (a.invoice.dueDate ?? "9").localeCompare(b.invoice.dueDate ?? "9")).slice(0, 50).map(brief)])) as Record<keyof typeof groups, ReturnType<typeof brief>[]>,
    };
  }

  // ---- Several documents at once
  async bulkApprove(actor: Session, ids: string[]) {
    const done: string[] = [];
    const failed: { id: string; number: string; reason: string }[] = [];
    for (const id of [...new Set(ids)].slice(0, 200)) {
      try {
        await this.approveInvoice(actor, id);
        done.push(id);
      } catch (error) {
        let number = "";
        try { number = this.getInvoice(actor, id).invoice.number ?? ""; } catch { /* not this company's invoice */ }
        failed.push({ id, number, reason: error instanceof Error ? error.message : "Failed." });
      }
    }
    return { done, failed };
  }

  // ---- Sales report: what was invoiced, in euro
  salesReport(actor: Session, year: number) {
    const round = (value: number) => Math.round((value + Number.EPSILON) * 100) / 100;
    const months = Array.from({ length: 12 }, (_, index) => ({ month: `${year}-${String(index + 1).padStart(2, "0")}`, net: 0, vat: 0, gross: 0, count: 0 }));
    const customers = new Map<string, { name: string; net: number; count: number }>();
    const products = new Map<string, { name: string; net: number; quantity: number }>();
    const taxes = new Map<string, { category: string; rate: number; net: number; vat: number }>();
    let withoutRate = 0;
    for (const item of this.listInvoices(actor)) {
      if (item.direction !== "outgoing" || !["approved", "sent", "partial", "paid"].includes(item.status)) continue;
      const date = item.invoice.issueDate ?? "";
      if (!date.startsWith(String(year))) continue;
      const foreign = (item.invoice.currency || "EUR") !== "EUR";
      if (foreign && !item.invoice.exchangeRate) withoutRate += 1;
      // Credit notes count against the turnover. Foreign currency is stated in euro with the rate on the invoice.
      const factor = (documentKind(item.invoice) === "credit" ? -1 : 1) / (foreign && item.invoice.exchangeRate ? item.invoice.exchangeRate : 1);
      const totals = invoiceTotals(item.invoice);
      const month = months[Number(date.slice(5, 7)) - 1];
      if (month) {
        month.net += totals.net * factor;
        month.vat += totals.vat * factor;
        month.gross += totals.gross * factor;
        month.count += 1;
      }
      const name = item.invoice.buyer?.name || "(ohne Namen)";
      const customer = customers.get(name) ?? { name, net: 0, count: 0 };
      customer.net += totals.net * factor;
      customer.count += 1;
      customers.set(name, customer);
      for (const line of item.invoice.lines ?? []) {
        const net = lineNet(line) * factor;
        const product = products.get(line.name) ?? { name: line.name, net: 0, quantity: 0 };
        product.net += net;
        product.quantity += (Number(line.quantity) || 0) * Math.sign(factor);
        products.set(line.name, product);
        const category = line.vatCategory ?? "S";
        const rate = category === "S" ? Number(line.vatRate) || 0 : 0;
        const key = `${category}|${rate}`;
        const tax = taxes.get(key) ?? { category, rate, net: 0, vat: 0 };
        tax.net += net;
        tax.vat += (net * rate) / 100;
        taxes.set(key, tax);
      }
    }
    const tidy = <T extends Record<string, unknown>>(row: T) => Object.fromEntries(Object.entries(row).map(([key, value]) => [key, typeof value === "number" && key !== "rate" && key !== "count" ? round(value) : value])) as T;
    const monthRows = months.map(tidy);
    return {
      year,
      total: tidy({ net: monthRows.reduce((sum, row) => sum + row.net, 0), vat: monthRows.reduce((sum, row) => sum + row.vat, 0), gross: monthRows.reduce((sum, row) => sum + row.gross, 0), count: monthRows.reduce((sum, row) => sum + row.count, 0) }),
      months: monthRows,
      customers: [...customers.values()].map(tidy).sort((a, b) => b.net - a.net).slice(0, 25),
      products: [...products.values()].map(tidy).sort((a, b) => b.net - a.net).slice(0, 25),
      taxes: [...taxes.values()].map(tidy).sort((a, b) => b.rate - a.rate || a.category.localeCompare(b.category)),
      withoutRate,
    };
  }

  // ---- Time entries (trades and services): hours now, invoice later
  listTimeEntries(actor: Session) {
    const customers = new Map(this.listCustomers(actor).map((customer) => [customer.id, customer.name]));
    return (this.requireTenant(actor.tenantId).timeEntries ?? []).map((entry) => ({ ...entry, customerName: customers.get(entry.customerId) ?? "" })).sort((a, b) => b.date.localeCompare(a.date));
  }

  saveTimeEntry(actor: Session, input: Partial<TimeEntry>) {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    const customer = this.customers.get(String(input.customerId ?? ""));
    if (!customer || customer.tenantId !== actor.tenantId) throw new Error("Customer not found.");
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? ""))) throw new Error("A time entry needs a date.");
    const hours = Number(input.hours);
    if (!(hours > 0) || hours > 24) throw new Error("Hours must be between 0 and 24.");
    if (!String(input.description ?? "").trim()) throw new Error("A time entry needs a description.");
    const list = tenant.timeEntries ?? [];
    const existing = input.id ? list.find((entry) => entry.id === input.id) : undefined;
    if (existing?.invoiceId) throw new Error("This time entry is already invoiced.");
    const entry: TimeEntry = {
      id: existing?.id ?? randomUUID(),
      date: String(input.date),
      customerId: customer.id,
      description: String(input.description).trim().slice(0, 300),
      hours: Math.round(hours * 100) / 100,
      rate: Math.max(Math.round((Number(input.rate) || 0) * 100) / 100, 0),
      userId: existing?.userId ?? actor.userId,
    };
    tenant.timeEntries = existing ? list.map((item) => (item.id === entry.id ? entry : item)) : [...list, entry];
    this.persist();
    return entry;
  }

  deleteTimeEntry(actor: Session, id: string) {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    const entry = (tenant.timeEntries ?? []).find((item) => item.id === id);
    if (!entry) throw new Error("Time entry not found.");
    if (entry.invoiceId) throw new Error("This time entry is already invoiced.");
    tenant.timeEntries = (tenant.timeEntries ?? []).filter((item) => item.id !== id);
    this.persist();
    return { ok: true };
  }

  // One draft invoice for all open hours of a customer. Every entry becomes a labour line.
  async invoiceTimeEntries(actor: Session, customerId: string, ids?: string[]): Promise<StoredInvoice> {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    const customer = this.customers.get(customerId);
    if (!customer || customer.tenantId !== actor.tenantId) throw new Error("Customer not found.");
    const open = (tenant.timeEntries ?? []).filter((entry) => entry.customerId === customerId && !entry.invoiceId && (!ids?.length || ids.includes(entry.id))).sort((a, b) => a.date.localeCompare(b.date));
    if (!open.length) throw new Error("There are no open hours for this customer.");
    const today = new Date().toISOString().slice(0, 10);
    const days = customer.paymentDays ?? 14;
    const due = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
    const invoice: Invoice = {
      number: this.nextInvoiceNumber(actor),
      issueDate: today,
      dueDate: due,
      periodStart: open[0]!.date,
      periodEnd: open[open.length - 1]!.date,
      currency: "EUR",
      profile: (customer.profile as Invoice["profile"]) ?? "en16931",
      seller: {
        name: tenant.name,
        street: tenant.profile?.street ?? "",
        postcode: tenant.profile?.postcode ?? "",
        city: tenant.profile?.city ?? "",
        country: tenant.profile?.country || "DE",
        vatId: tenant.profile?.vatId,
        email: tenant.profile?.email,
        phone: tenant.profile?.phone,
        contactName: tenant.profile?.contactName,
      },
      buyer: { name: customer.name, street: customer.street, postcode: customer.postcode, city: customer.city, country: customer.country, vatId: customer.vatId, email: customer.invoiceEmail || customer.email },
      buyerReference: customer.buyerReference,
      paymentTerms: customer.paymentTerms || `Zahlbar innerhalb von ${days} Tagen ohne Abzug`,
      iban: tenant.iban,
      bic: tenant.bic,
      lines: open.map((entry, index) => ({ id: String(index + 1), name: `${germanDate(entry.date)}: ${entry.description}`, quantity: entry.hours, unit: "HUR", netPrice: entry.rate, vatRate: 19, labour: true })),
    };
    const prepared = normalizeInvoice(this.completeSeller(actor, invoice));
    const saved = await this.saveInvoice(actor, prepared, writeInvoiceXml(prepared, prepared.profile === "xrechnung" ? "ubl" : "cii"), { status: "draft", direction: "outgoing" });
    saved.origin = { kind: "time", ids: open.map((entry) => entry.id), label: `${open.length}` };
    for (const entry of open) entry.invoiceId = saved.id;
    this.persist();
    return saved;
  }

  // ---- Price lists
  listPriceLists(actor: Session): PriceList[] {
    return this.requireTenant(actor.tenantId).priceLists ?? [];
  }

  savePriceList(actor: Session, input: Partial<PriceList>): PriceList {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    const name = String(input.name ?? "").trim().slice(0, 80);
    if (!name) throw new Error("A price list needs a name.");
    const prices: Record<string, number> = {};
    for (const [productId, price] of Object.entries(input.prices ?? {}).slice(0, 2000)) {
      const product = this.products.get(productId);
      if (product && product.tenantId === actor.tenantId && Number(price) >= 0 && price !== ("" as unknown)) prices[productId] = Math.round(Number(price) * 100) / 100;
    }
    const list: PriceList = { id: (tenant.priceLists ?? []).some((item) => item.id === input.id) ? String(input.id) : randomUUID(), name, discountPercent: Math.min(Math.max(Number(input.discountPercent) || 0, 0), 100), prices };
    tenant.priceLists = [...(tenant.priceLists ?? []).filter((item) => item.id !== list.id), list];
    this.persist();
    return list;
  }

  deletePriceList(actor: Session, id: string) {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    tenant.priceLists = (tenant.priceLists ?? []).filter((item) => item.id !== id);
    for (const customer of this.customers.values()) if (customer.tenantId === actor.tenantId && customer.priceListId === id) customer.priceListId = undefined;
    this.persist();
    return { ok: true };
  }

  // The price a customer pays for a product: the fixed price of their list, else the list discount, else the normal price.
  priceFor(actor: Session, customerId: string | undefined, productId: string): { netPrice: number; discountPercent: number; list?: string } {
    const product = this.products.get(productId);
    if (!product || product.tenantId !== actor.tenantId) throw new Error("Product not found.");
    const customer = customerId ? this.customers.get(customerId) : undefined;
    const list = customer && customer.tenantId === actor.tenantId ? this.listPriceLists(actor).find((item) => item.id === customer.priceListId) : undefined;
    if (!list) return { netPrice: product.netPrice, discountPercent: 0 };
    if (list.prices[productId] != null) return { netPrice: list.prices[productId]!, discountPercent: 0, list: list.name };
    return { netPrice: product.netPrice, discountPercent: list.discountPercent, list: list.name };
  }

  // ---- Purchase orders and the comparison with the bill
  listPurchaseOrders(actor: Session) {
    const invoices = this.listInvoices(actor).filter((item) => item.direction === "incoming");
    return (this.requireTenant(actor.tenantId).purchaseOrders ?? []).map((order) => {
      const bills = invoices.filter((item) => sameReference(item.invoice.orderReference, order.number) && item.status !== "rejected");
      const billed = Math.round(bills.reduce((sum, item) => sum + invoiceTotals(item.invoice).net, 0) * 100) / 100;
      return { ...order, billed, open: Math.round((order.net - billed) * 100) / 100, bills: bills.map((item) => ({ id: item.id, number: item.invoice.number ?? "" })), state: !bills.length ? "open" : Math.abs(order.net - billed) < 0.01 ? "billed" : billed < order.net ? "partly" : "over" };
    }).sort((a, b) => b.date.localeCompare(a.date));
  }

  savePurchaseOrder(actor: Session, input: Partial<PurchaseOrder>): PurchaseOrder {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    const number = String(input.number ?? "").trim().slice(0, 40);
    if (!number) throw new Error("A purchase order needs a number.");
    if (!String(input.supplier ?? "").trim()) throw new Error("A purchase order needs a supplier.");
    const lines = (Array.isArray(input.lines) ? input.lines : []).map((line) => ({ name: String(line.name ?? "").trim().slice(0, 200), quantity: Number(line.quantity) || 0, netPrice: Number(line.netPrice) || 0 })).filter((line) => line.name && line.quantity > 0).slice(0, 200);
    if (!lines.length) throw new Error("A purchase order needs at least one line.");
    const list = tenant.purchaseOrders ?? [];
    const existing = list.find((order) => order.id === input.id);
    if (list.some((order) => order.id !== existing?.id && sameReference(order.number, number))) throw new Error("This purchase order number is already in use.");
    const order: PurchaseOrder = {
      id: existing?.id ?? randomUUID(),
      number,
      supplier: String(input.supplier).trim().slice(0, 200),
      date: /^\d{4}-\d{2}-\d{2}$/.test(String(input.date ?? "")) ? String(input.date) : new Date().toISOString().slice(0, 10),
      lines,
      net: Math.round(lines.reduce((sum, line) => sum + line.quantity * line.netPrice, 0) * 100) / 100,
      note: input.note ? String(input.note).slice(0, 500) : undefined,
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    };
    tenant.purchaseOrders = [...list.filter((item) => item.id !== order.id), order];
    this.persist();
    return order;
  }

  deletePurchaseOrder(actor: Session, id: string) {
    this.requireRole(actor, ["owner", "creator"]);
    const tenant = this.requireTenant(actor.tenantId);
    tenant.purchaseOrders = (tenant.purchaseOrders ?? []).filter((item) => item.id !== id);
    this.persist();
    return { ok: true };
  }

  // Does the bill fit what was ordered? Compared by the order number on the bill and the net amounts of all bills for it.
  orderMatch(actor: Session, stored: StoredInvoice): OrderMatch | undefined {
    const reference = stored.invoice.orderReference?.trim();
    const orders = this.requireTenant(actor.tenantId).purchaseOrders ?? [];
    if (stored.direction !== "incoming" || !reference || !orders.length) return undefined;
    const invoiceNet = invoiceTotals(stored.invoice).net;
    const order = orders.find((item) => sameReference(item.number, reference));
    if (!order) return { number: reference, state: "unknown", invoiceNet };
    const others = this.listInvoices(actor).filter((item) => item.id !== stored.id && item.direction === "incoming" && item.status !== "rejected" && sameReference(item.invoice.orderReference, order.number));
    const billed = Math.round((others.reduce((sum, item) => sum + invoiceTotals(item.invoice).net, 0) + invoiceNet) * 100) / 100;
    const difference = Math.round((billed - order.net) * 100) / 100;
    return { number: order.number, orderId: order.id, state: difference > 0.009 ? "differs" : "matched", orderNet: order.net, invoiceNet, difference };
  }

  moduleFlags(actor: Session): ModuleFlags {
    const saved = this.requireTenant(actor.tenantId).modules;
    return {
      quotes: saved?.quotes !== false,
      recurring: saved?.recurring !== false,
      reminders: saved?.reminders !== false,
      peppol: saved?.peppol !== false,
    };
  }

  setModuleFlags(actor: Session, input: Partial<ModuleFlags>) {
    this.requireRole(actor, ["owner"]);
    const tenant = this.requireTenant(actor.tenantId);
    // Only the known switches are kept, and only as yes or no.
    const next = this.moduleFlags(actor);
    for (const key of Object.keys(next) as (keyof ModuleFlags)[]) {
      if (typeof input?.[key] === "boolean") next[key] = input[key];
    }
    tenant.modules = next;
    this.persist();
    return tenant.modules;
  }

  protected requireUser(userId: string): User {
    const user = this.users.get(userId);
    if (!user) throw new Error("User not found.");
    return user;
  }

  protected requireTenant(tenantId: string): Tenant {
    const tenant = this.tenants.get(tenantId);
    if (!tenant) throw new Error("Company not found.");
    return tenant;
  }

  protected requireRole(actor: Session, roles: Role[]) {
    if (!roles.includes(actor.role)) throw new Error("This role cannot do that.");
  }

  protected persist() {
    if (this.holdPersist) return;
    if (!this.dataDir) {
      this.onPersist?.();
      return;
    }
    mkdirSync(this.dataDir, { recursive: true });
    // Write a new file first and swap it in, so a crash in the middle cannot leave half a file.
    const file = path.join(this.dataDir, "state.json");
    const temp = `${file}.tmp`;
    writeFileSync(temp, JSON.stringify(this.exportSnapshot()));
    if (existsSync(file)) renameSync(file, `${file}.bak`);
    renameSync(temp, file);
    this.onPersist?.();
  }

  protected load() {
    if (!this.dataDir) return;
    const file = path.join(this.dataDir, "state.json");
    if (!existsSync(file)) {
      if (existsSync(`${file}.bak`)) {
        throw new Error(`${file} is missing but ${file}.bak exists. Copy the backup back before starting.`);
      }
      mkdirSync(this.dataDir, { recursive: true });
      return;
    }
    let snapshot: Snapshot;
    try {
      snapshot = JSON.parse(readFileSync(file, "utf8")) as Snapshot;
      if (!snapshot || !Array.isArray(snapshot.tenants)) throw new Error("no companies list");
    } catch (error) {
      // Starting empty here would overwrite every company on the next save.
      throw new Error(
        `${file} is damaged and was not loaded (${error instanceof Error ? error.message : "unreadable"}). ` +
          `The app will not start with empty data. Restore ${file}.bak or a backup.`,
      );
    }
    const hadLegacyFiles = Boolean(snapshot.archiveFiles && Object.keys(snapshot.archiveFiles).length);
    this.importSnapshot(snapshot);
    if (hadLegacyFiles) this.persist();
  }
}

// Leaves out empty values, so an import does not wipe what is already stored.
function defined<T extends object>(row: T): Partial<T> {
  return Object.fromEntries(Object.entries(row).filter(([, value]) => value !== undefined && value !== "")) as Partial<T>;
}

export function cleanCustom(custom?: Record<string, string>) {
  if (!custom) return undefined;
  const clean: Record<string, string> = {};
  for (const [key, value] of Object.entries(custom)) {
    if (key && value != null && String(value).trim()) clean[key] = String(value).trim();
  }
  return clean;
}

export function fieldName(value: string) {
  const name = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  if (!name) throw new Error("A field name is required.");
  return name;
}

export function daysBetween(from: string, to: string) {
  const start = new Date(`${from}T00:00:00`);
  const end = new Date(`${to}T00:00:00`);
  return Math.round((end.getTime() - start.getTime()) / 86400000);
}

export const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROFILE_TEXT_FIELDS = [
  "street", "postcode", "city", "country", "vatId", "taxNumber", "email", "phone",
  "contactName", "peppolId", "registerCourt", "registerNumber", "managingDirectors", "footer",
] as const;

export function cleanEmail(value: string): string {
  const email = String(value ?? "").trim().toLowerCase();
  if (!EMAIL_PATTERN.test(email) || email.length > 254) throw new Error("The email address is invalid.");
  return email;
}

export function assertPassword(password: string) {
  if (typeof password !== "string" || password.length < 8) throw new Error("The password needs at least 8 characters.");
  if (password.length > 200) throw new Error("The password is too long.");
}

export function emptyInvoice(): Invoice {
  return {
    number: "",
    issueDate: "",
    currency: "EUR",
    seller: { name: "", street: "", postcode: "", city: "", country: "" },
    buyer: { name: "", street: "", postcode: "", city: "", country: "" },
    lines: [],
  };
}

export function recipientEmails(value: string) {
  return [...value.toLowerCase().matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/g)].map((match) => match[0]);
}

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 32).toString("hex");
  return `${salt}:${hash}`;
}

// Tokens are long random values, so a plain SHA-256 is enough and costs almost nothing per request.
export function hashToken(token: string): string {
  return `s2:${createHash("sha256").update(token).digest("hex")}`;
}

// Tokens issued before this change were stored with the old, slow hash. They keep working.
export function tokenMatcher(token: string) {
  const modern = hashToken(token);
  let legacy: string | undefined;
  return (stored: string | undefined) => {
    if (!stored) return false;
    if (stored.startsWith("s2:")) return stored === modern;
    legacy ??= scryptSync(token, "portal", 16).toString("hex");
    return stored === legacy;
  };
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const actual = scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

// Order numbers are compared without spaces, dashes and case: "PO-4711" and "po 4711" are the same order.
function sameReference(a: string | undefined, b: string | undefined): boolean {
  const clean = (value: string | undefined) => String(value ?? "").replace(/[\s\-_/.]/g, "").toLowerCase();
  return Boolean(clean(a)) && clean(a) === clean(b);
}

type TimelineEvent = {
  at: string;
  action: string;
  user: string;
  proof: string;
  seq: number;
  text?: string;
  subject?: string;
  to?: string;
  pinned?: boolean;
  fields?: FieldChange[];
};

// The fields a person looks for in the history of a draft: old value and new value.
function changedFields(before: Invoice, after: Invoice): FieldChange[] {
  const lines = (invoice: Invoice) => (invoice.lines ?? []).map((line) => [line.name, line.quantity, line.netPrice, line.discountPercent ?? 0, line.vatRate].join("|")).join("\n");
  const total = (invoice: Invoice) => invoiceTotals(invoice).payable.toFixed(2);
  const pairs: [FieldChange["field"], string, string][] = [
    ["number", before.number ?? "", after.number ?? ""],
    ["issueDate", before.issueDate ?? "", after.issueDate ?? ""],
    ["dueDate", before.dueDate ?? "", after.dueDate ?? ""],
    ["buyer", before.buyer?.name ?? "", after.buyer?.name ?? ""],
    ["gross", total(before), total(after)],
  ];
  const changed = pairs.filter(([, from, to]) => from !== to).map(([field, from, to]) => ({ field, from, to }));
  if (lines(before) !== lines(after)) changed.push({ field: "lines", from: String(before.lines?.length ?? 0), to: String(after.lines?.length ?? 0) });
  return changed;
}

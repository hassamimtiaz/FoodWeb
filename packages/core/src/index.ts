export { AppError, isAppError, type ErrorCode } from "./errors";
export { resolvePrincipal, type Principal, type VerifiedClaims } from "./identity/identity";
export {
  listMemberships, requireTenantAccess, requirePermission,
  type TenantContext, type TenantStatus, type MembershipSummary,
} from "./identity/access";
export { permissionsFor, TENANT_ROLES, type TenantRole, type Permission } from "./identity/permissions";
export { createDeploymentRouter, type DeploymentRouter } from "./deployments/router";
export { listMenuItems, type AdminMenuItem } from "./catalog/menu";
export {
  getAdminMenu, getMenuItem, listCategoryOptions, createCategory, updateCategory, archiveCategory, moveCategory,
  saveMenuItem, setItemAvailability, archiveMenuItem, moveMenuItem, MAX_VARIANTS, MAX_ITEM_GROUPS,
  type AdminCategory, type AdminMenuEntry, type AdminVariant, type CategoryOption, type CategoryInput,
  type MenuItemInput, type VariantInput, type MoveDirection,
} from "./catalog/manage";
export {
  listModifierGroups, getModifierGroup, saveModifierGroup, archiveModifierGroup, describeSelectionRule, MAX_OPTIONS,
  type AdminModifierGroup, type AdminModifierOption, type ModifierGroupInput, type ModifierOptionInput,
} from "./catalog/modifiers";
export { requirePlatformOwner } from "./platform/access";
export {
  getTenantForPlatform, listTenantsForPlatform,
  type PlatformTenantDetail, type PlatformTenantSummary, type ProvisioningJobView, type OwnerInviteView, type InviteState,
} from "./platform/tenants";
export {
  createBusiness, retryProvisioning, newBusinessSchema, PROVISIONING_STEPS,
  type NewBusinessInput, type OnboardingDeps, type ProvisioningOutcome, type ProvisioningStep,
} from "./platform/onboarding";
export {
  changeStorefrontAddress, normalizeDomainInput, resolveAddress,
  type AddressChoice, type AddressKind, type DomainDeps,
} from "./platform/domains";
export {
  recordPlatformAudit, listPlatformAudit, type PlatformAuditEntry, type PlatformAuditView, type AuditFilter,
} from "./platform/audit";
export {
  changeTenantStatus, allowedStatusActions, STATUS_TRANSITIONS, type StatusAction, type StatusChangeInput,
} from "./platform/status";
export {
  createOwnerInvite, revokeInvite, previewInvite, acceptInvite, ownerInviteEmail, hashInviteToken, inviteLink, INVITE_TTL_DAYS,
  type InviteDeps, type CreatedInvite, type InvitePreview, type InviteAccount,
} from "./platform/invitations";
export {
  createResendMailer, guardTestAddresses, isUndeliverableAddress, escapeHtml,
  type Mailer, type EmailMessage, type SendResult,
} from "./notifications/mailer";
export {
  getBusinessSettings, isValidTimeZone, timeZones, SUPPORTED_CURRENCIES,
  type BusinessSettings, type Currency,
} from "./business/settings";
export {
  startUpload, finishUpload, viewUrls, VIEW_TTL_SECONDS,
  type MediaDeps, type MediaPurpose, type UploadIntent, type ReadyAsset,
} from "./media/media";
export { createS3Storage, type MediaStorage, type StorageConfig } from "./media/storage";
export {
  getBranding, saveBrandingDraft, publishBranding, type AdminBranding, type BrandingDraftInput,
} from "./branding/branding";
export {
  resolveSite, getStorefront, previewStorefront, publicImageUrl, PUBLIC_IMAGE_TTL_SECONDS,
  type Site, type SiteStatus, type Storefront, type PublicBranch, type PublicCategory, type PublicItem,
  type PublicOptionGroup, type PublicContact, type Merchandising, type PublicBanner,
} from "./storefront/storefront";
export {
  listBanners, createBanner, updateBanner, setBannerActive, deleteBanner, moveBanner, MAX_BANNERS,
  MAX_BANNER_HEADLINE, MAX_BANNER_BODY, MAX_BANNER_BUTTON, type AdminBanner, type BannerInput, type BannerLinkType,
} from "./storefront/banners";
export {
  getStorefrontSettings, saveStorefrontSettings, MAX_ANNOUNCEMENT, type StorefrontSettings, type StorefrontSettingsInput,
} from "./storefront/settings";
export {
  listBranches, getBranch, updateBranch, saveBranchHours, addClosure, removeClosure,
  type AdminBranch, type AdminClosure, type BranchSettingsInput, type ClosureInput,
} from "./branches/branches";
export {
  getContactDetails, saveContactDetails, type ContactDetails, type ContactDetailsInput,
} from "./business/contact";
export { checkAndCleanImage, sniffImageType, MAX_UPLOAD_BYTES, MIN_SIDE, UPLOAD_TYPES, type UploadType } from "./media/image";
export {
  PUBLISH_CONFIRMATION, getLaunchChecklist, publishStorefront,
  type LaunchCheck, type LaunchCheckKey, type LaunchChecklist, type PublishDeps,
} from "./business/publish";
export {
  MAX_ITEMS_PER_ORDER, MAX_LINES, MAX_QUANTITY_PER_LINE, priceCart,
  type BranchTerms, type CartLineInput, type CatalogItem, type Fulfillment, type Quote, type QuoteLine,
} from "./orders/pricing";
export {
  IDEMPOTENCY_WINDOW_HOURS, QuoteChangedError, TRACKING_DAYS, getQuote, placeOrder,
  type CartInput, type CheckoutInput, type OrderingState, type PlacedOrder,
} from "./orders/checkout";
export { getOrderByTracking, type OrderStatus, type TrackedOrder } from "./orders/tracking";
export {
  changeOrderStatus, getStaffOrder, listOrders,
  type OrderQueue, type StaffOrder, type StaffOrderSummary, type OrderStatusChangeInput,
} from "./orders/staff";
export { recordCashPayment, recordCashRefund } from "./orders/payments";
export { getReceipt, type Receipt } from "./orders/receipt";
export { runOutbox, type OutboxDeps, type OutboxRunOptions, type OutboxRunResult } from "./notifications/outbox";
export {
  MAX_ATTEMPTS, customerOrderEmail, maskEmail, retryDelayMs, staffOrderEmail, type CustomerTemplate, type OrderEmailData,
} from "./notifications/order-emails";
export {
  MAX_ALERT_EMAILS, getNotificationSettings, listDeliveryProblems, retryDelivery, saveNotificationSettings,
  type DeliveryProblem, type NotificationSettings, type NotificationSettingsInput,
} from "./notifications/settings";
export { MAX_REPORT_DAYS, getSalesReport, type SalesReport, type SalesReportInput } from "./reports/sales";
export { getDashboard, type Dashboard, type DashboardBranchStatus } from "./reports/dashboard";
export {
  EXPORT_KINDS, MAX_EXPORT_ROWS, exportDailySummary, exportItemsSold, exportOrders, exportReport, type ExportFile, type ExportKind,
} from "./reports/export";
export {
  WASTE_REASONS, createIngredient, getIngredient, listStock, recordCount, recordPurchase, recordWaste,
  renameIngredient, setIngredientArchived,
  type IngredientDetail, type IngredientKind, type InventoryBranch, type MovementKind, type StockList,
  type StockMovement, type StockRow, type WasteReason,
} from "./inventory/stock";

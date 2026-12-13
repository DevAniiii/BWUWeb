/**
 * Notifications module.
 *
 * Exposes the router factory, the service factory (consumed by the jobs module's
 * shortage scan and by the dashboard) and the model for index scripts.
 */

export { createNotificationsRouter } from "./notifications.routes.js";

export { createNotificationsService } from "./notifications.service.js";
export type {
  NotificationsService,
  NotificationPage,
  UnreadCount,
  MarkReadResult,
} from "./notifications.service.js";

export { NotificationModel, isSafeAppLink } from "./notification.model.js";
export type { NotificationFields } from "./notification.model.js";

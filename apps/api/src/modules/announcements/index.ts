/**
 * Announcements module.
 *
 * The public surface is the router factory for `container.ts`, the service factory
 * (and its interface) for the dashboard module, and the two models so index
 * migration scripts and integration tests can address the collections directly.
 */

export { createAnnouncementsRouter } from "./announcements.routes.js";

export { createAnnouncementsService } from "./announcements.service.js";
export type { AnnouncementsService, AnnouncementPage } from "./announcements.service.js";

export {
  AnnouncementModel,
  AnnouncementReadModel,
  buildAudienceKey,
  buildViewerTokens,
} from "./announcement.model.js";
export type { AnnouncementFields, AnnouncementReadFields } from "./announcement.model.js";

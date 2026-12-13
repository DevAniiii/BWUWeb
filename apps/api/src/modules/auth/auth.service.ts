import { Types } from "mongoose";

import { resolvePermissions, type Permission } from "@ams/contracts";

import { deriveCsrfToken, generateOpaqueToken, sha256Hex } from "../../infra/crypto/tokens.js";
import type { PasswordHasher } from "../../infra/crypto/password.js";
import {
  AppError,
  notFound,
  referentialIntegrity,
  sessionExpired,
  validationError,
} from "../../infra/errors/app-error.js";
import type { SessionRecord } from "../../infra/session/session-store.js";
import type { Deps } from "../module-deps.js";
import type { SettingsService } from "../settings/settings.service.js";
import {
  PasswordResetTokenModel,
  PASSWORD_RESET_TOKEN_TTL_MINUTES,
} from "../users/password-reset-token.model.js";
import {
  createUsersService,
  AccountsModel,
  type PrincipalSnapshot,
  type UsersService,
} from "../users/users.service.js";


const TIMING_EQUALISATION_PLAINTEXT = "ams-timing-equalisation-placeholder";

const GENERIC_RESET_MESSAGE =
  "If an account exists for that address, a password reset link has been sent.";

export interface AuthServiceOptions {
  readonly passwordHasher: PasswordHasher;
  readonly settings: SettingsService;
  readonly users?: UsersService;
}

export interface RequestContext {
  readonly ip: string | null;
  readonly userAgent: string | null;
  readonly requestId?: string | null;
}

export interface LoginInput {
  readonly identifier: string;
  readonly password: string;
  readonly rememberMe: boolean;
}

export interface AuthenticatedSession {
  readonly session: SessionRecord;
  readonly principal: PrincipalSnapshot;
  readonly csrfToken: string;
}

export interface PasswordResetAccepted {
  readonly accepted: true;
  readonly message: string;
  readonly deliveryToken: string | null;
}

export interface AuthService {
  login(input: LoginInput, context: RequestContext): Promise<AuthenticatedSession>;
  logout(sessionId: string, context?: RequestContext): Promise<void>;
  revokeAllSessions(userId: string, reason?: string): Promise<number>;
  changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    sessionId: string,
    context?: RequestContext,
  ): Promise<AuthenticatedSession>;
  requestPasswordReset(email: string, context?: RequestContext): Promise<PasswordResetAccepted>;
  completePasswordReset(
    token: string,
    newPassword: string,
    context?: RequestContext,
  ): Promise<{ userId: string }>;
  getSession(sessionId: string): Promise<{ session: SessionRecord; principal: PrincipalSnapshot }>;
}

export function createAuthService(deps: Deps, opts: AuthServiceOptions): AuthService {
  const hasher = opts.passwordHasher;
  const settings = opts.settings ?? deps.settings;
  const users =
    opts.users ??
    createUsersService(
      { ...deps, settings },
      { passwordHasher: hasher },
    );

  const dummyDigest: Promise<string> = hasher.hash(TIMING_EQUALISATION_PLAINTEXT);

  function invalidCredentials(): AppError {
    return new AppError(
      "INVALID_CREDENTIALS",
      "The email address or password you entered is not correct",
    );
  }

  function resolvePermissionsFor(user: {
    primaryRole: PrincipalSnapshot["user"]["primaryRole"];
    permissionOverrides?: { granted?: readonly string[]; revoked?: readonly string[] } | null;
  }, bundle: readonly string[]): Permission[] {
    return resolvePermissions(user.primaryRole, bundle, {
      granted: user.permissionOverrides?.granted ?? [],
      revoked: user.permissionOverrides?.revoked ?? [],
    });
  }

  async function login(input: LoginInput, context: RequestContext): Promise<AuthenticatedSession> {
    const security = (await settings.get()).security;

    const lookup = await users.findByIdentifier(input.identifier);

    if (!lookup) {
      await hasher.verify(await dummyDigest, input.password);
      await deps.audit.recordStandalone({
        action: "auth.login_failed",
        resourceType: "User",
        resourceId: null,
        actor: null,
        reason: "Unknown identifier",
        ipAddress: context.ip,
        userAgent: context.userAgent,
        requestId: context.requestId ?? null,
      });
      throw invalidCredentials();
    }

    const { user, studentProfile, facultyProfile } = lookup;

    if (user.lockedUntil && user.lockedUntil.getTime() > Date.now()) {
      const retryAfterSeconds = Math.max(
        1,
        Math.ceil((user.lockedUntil.getTime() - Date.now()) / 1000),
      );
      throw new AppError(
        "ACCOUNT_LOCKED",
        "This account is temporarily locked after too many failed sign-in attempts",
        { details: { retryAfterSeconds } },
      );
    }

    if (user.status === "suspended") {
      throw new AppError(
        "ACCOUNT_SUSPENDED",
        user.statusReason?.trim()
          ? `This account is suspended: ${user.statusReason}`
          : "This account is suspended. Contact the registrar's office.",
      );
    }

    if (user.status === "invited") {
      throw new AppError(
        "ACCOUNT_NOT_ACTIVE",
        "This account has not been set up yet. Complete your account setup using the invitation you were sent.",
      );
    }

    let verified = false;
    if (user.passwordHash) {
      verified = await hasher.verify(user.passwordHash, input.password);
    } else {
      await hasher.verify(await dummyDigest, input.password);
    }

    if (!verified) {
      await recordFailedAttempt(user._id, security);
      await deps.audit.recordStandalone({
        action: "auth.login_failed",
        resourceType: "User",
        resourceId: String(user._id),
        resourceLabel: user.email,
        actor: { userId: String(user._id), role: user.primaryRole, name: user.name },
        reason: "Incorrect password",
        ipAddress: context.ip,
        userAgent: context.userAgent,
        requestId: context.requestId ?? null,
      });
      throw invalidCredentials();
    }

    const now = new Date();
    const unlocking = user.status === "locked";
    const rehashed = user.passwordHash ? hasher.needsRehash(user.passwordHash) : false;
    const updates: Record<string, unknown> = {
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: now,
      lastLoginIp: context.ip,
    };
    if (unlocking) {
      updates["status"] = "active";
      updates["statusReason"] = null;
    }
    if (rehashed) {
      updates["passwordHash"] = await hasher.hash(input.password);
    }
    await AccountsModel.updateOne({ _id: user._id }, { $set: updates });

    const roleBundle = await settings.rolePermissions(user.primaryRole);
    const permissions = resolvePermissionsFor(user, roleBundle);
    const ttlSeconds = input.rememberMe
      ? security.rememberMeTimeoutDays * 24 * 60 * 60
      : security.idleTimeoutMinutes * 60;

    const session = await deps.sessions.create({
      userId: String(user._id),
      roles: user.roles,
      primaryRole: user.primaryRole,
      permissions,
      tokenVersion: user.tokenVersion,
      csrfSecret: generateOpaqueToken(32),
      ttlSeconds,
      ipAddress: context.ip,
      userAgent: context.userAgent,
      rememberMe: input.rememberMe,
    });

    await deps.audit.recordStandalone({
      action: "auth.login_succeeded",
      resourceType: "User",
      resourceId: String(user._id),
      resourceLabel: user.email,
      actor: { userId: String(user._id), role: user.primaryRole, name: user.name },
      ipAddress: context.ip,
      userAgent: context.userAgent,
      requestId: context.requestId ?? null,
    });

    user.set({
      failedLoginAttempts: 0,
      lockedUntil: null,
      lastLoginAt: now,
      lastLoginIp: context.ip,
      ...(unlocking ? { status: "active", statusReason: null } : {}),
    });

    return {
      session,
      principal: { user, studentProfile, facultyProfile, permissions },
      csrfToken: deriveCsrfToken(deps.env.SESSION_SECRET, session.id),
    };
  }

  async function recordFailedAttempt(
    userId: Types.ObjectId,
    security: { maxFailedLoginAttempts: number; lockoutMinutes: number },
  ): Promise<void> {
    const updated = await AccountsModel.findOneAndUpdate(
      { _id: userId },
      { $inc: { failedLoginAttempts: 1 } },
      { new: true },
    );
    const attempts = updated?.failedLoginAttempts ?? 1;
    if (attempts >= security.maxFailedLoginAttempts) {
      await AccountsModel.updateOne(
        { _id: userId },
        {
          $set: {
            status: "locked",
            lockedUntil: new Date(Date.now() + security.lockoutMinutes * 60 * 1000),
          },
        },
      );
    }
  }

  async function logout(sessionId: string, context?: RequestContext): Promise<void> {
    const record = await deps.sessions.get(sessionId);
    if (!record) return;
    await deps.sessions.destroy(sessionId);
    await deps.audit.recordStandalone({
      action: "auth.logout",
      resourceType: "User",
      resourceId: record.userId,
      actor: { userId: record.userId, role: record.primaryRole },
      ipAddress: context?.ip ?? null,
      userAgent: context?.userAgent ?? null,
      requestId: context?.requestId ?? null,
    });
  }

  async function revokeAllSessions(userId: string, reason?: string): Promise<number> {
    const revoked = await deps.sessions.destroyAllForUser(userId);
    await deps.audit.recordStandalone({
      action: "auth.session_revoked",
      resourceType: "User",
      resourceId: userId,
      actor: { userId },
      reason: reason ?? "All sessions revoked by the account holder",
    });
    return revoked;
  }

  async function changePassword(
    userId: string,
    currentPassword: string,
    newPassword: string,
    sessionId: string,
    context?: RequestContext,
  ): Promise<AuthenticatedSession> {
    if (!Types.ObjectId.isValid(userId)) throw sessionExpired();

    const user = await AccountsModel.findById(userId).select("+passwordHash");
    if (!user) throw sessionExpired();

    if (!user.passwordHash || !(await hasher.verify(user.passwordHash, currentPassword))) {
      throw validationError("Your current password is not correct", [
        {
          path: "currentPassword",
          code: "invalid",
          message: "This is not the account's current password",
        },
      ]);
    }

    const passwordHash = await hasher.hash(newPassword);
    const updated = await AccountsModel.findByIdAndUpdate(
      user._id,
      {
        $set: {
          passwordHash,
          passwordChangedAt: new Date(),
          mustChangePassword: false,
          updatedBy: user._id,
        },
        $inc: { tokenVersion: 1 },
      },
      { new: true, runValidators: true },
    );
    if (!updated) throw referentialIntegrity("The account disappeared during the password change");

    await deps.sessions.destroyAllForUser(userId);
    await deps.sessions.destroy(sessionId);

    const security = (await settings.get()).security;
    const roleBundle = await settings.rolePermissions(updated.primaryRole);
    const session = await deps.sessions.create({
      userId: String(updated._id),
      roles: updated.roles,
      primaryRole: updated.primaryRole,
      permissions: resolvePermissionsFor(updated, roleBundle),
      tokenVersion: updated.tokenVersion,
      csrfSecret: generateOpaqueToken(32),
      ttlSeconds: security.idleTimeoutMinutes * 60,
      ipAddress: context?.ip ?? null,
      userAgent: context?.userAgent ?? null,
      rememberMe: false,
    });

    await deps.audit.recordStandalone({
      action: "auth.password_changed",
      resourceType: "User",
      resourceId: String(updated._id),
      resourceLabel: updated.email,
      actor: { userId, role: updated.primaryRole, name: updated.name },
      ipAddress: context?.ip ?? null,
      userAgent: context?.userAgent ?? null,
      requestId: context?.requestId ?? null,
    });

    const principal = await users.loadPrincipal(String(updated._id));
    if (!principal) throw referentialIntegrity("The account disappeared during the password change");

    return {
      session,
      principal,
      csrfToken: deriveCsrfToken(deps.env.SESSION_SECRET, session.id),
    };
  }

  async function requestPasswordReset(
    email: string,
    context?: RequestContext,
  ): Promise<PasswordResetAccepted> {
    const user = await users.findByEmail(email);
    if (!user) {
      return { accepted: true, message: GENERIC_RESET_MESSAGE, deliveryToken: null };
    }

    const token = generateOpaqueToken(32);
    const now = new Date();

    await PasswordResetTokenModel.updateMany(
      { userId: user._id, usedAt: null },
      { $set: { usedAt: now } },
    );
    await PasswordResetTokenModel.create({
      userId: user._id,
      tokenHash: sha256Hex(token),
      expiresAt: new Date(now.getTime() + PASSWORD_RESET_TOKEN_TTL_MINUTES * 60 * 1000),
      usedAt: null,
      requestedIp: context?.ip ?? null,
    });

    await deps.audit.recordStandalone({
      action: "auth.password_reset_requested",
      resourceType: "User",
      resourceId: String(user._id),
      resourceLabel: user.email,
      actor: { userId: String(user._id) },
      ipAddress: context?.ip ?? null,
      userAgent: context?.userAgent ?? null,
      requestId: context?.requestId ?? null,
    });

    return { accepted: true, message: GENERIC_RESET_MESSAGE, deliveryToken: token };
  }

  async function completePasswordReset(
    token: string,
    newPassword: string,
    context?: RequestContext,
  ): Promise<{ userId: string }> {
    const now = new Date();
    const record = await PasswordResetTokenModel.findOneAndUpdate(
      { tokenHash: sha256Hex(token), usedAt: null, expiresAt: { $gt: now } },
      { $set: { usedAt: now } },
      { new: true },
    );
    if (!record) {
      throw new AppError(
        "VALIDATION_FAILED",
        "This password reset link is invalid or has expired. Request a new one.",
        { status: 400 },
      );
    }

    const passwordHash = await hasher.hash(newPassword);
    const user = await AccountsModel.findById(record.userId);
    if (!user) {
      throw notFound("Password reset link");
    }

    const nextStatus = user.status === "suspended" ? "suspended" : "active";
    await AccountsModel.updateOne(
      { _id: user._id },
      {
        $set: {
          passwordHash,
          passwordChangedAt: now,
          mustChangePassword: false,
          status: nextStatus,
          statusReason: nextStatus === "active" ? null : user.statusReason,
          failedLoginAttempts: 0,
          lockedUntil: null,
        },
        $inc: { tokenVersion: 1 },
      },
    );

    await deps.sessions.destroyAllForUser(String(user._id));

    await deps.audit.recordStandalone({
      action: "auth.password_reset_completed",
      resourceType: "User",
      resourceId: String(user._id),
      resourceLabel: user.email,
      actor: { userId: String(user._id) },
      ipAddress: context?.ip ?? null,
      userAgent: context?.userAgent ?? null,
      requestId: context?.requestId ?? null,
    });

    return { userId: String(user._id) };
  }

  async function getSession(
    sessionId: string,
  ): Promise<{ session: SessionRecord; principal: PrincipalSnapshot }> {
    const session = await deps.sessions.get(sessionId);
    if (!session) throw sessionExpired();

    const principal = await users.loadPrincipal(session.userId);
    if (
      !principal ||
      principal.user.status !== "active" ||
      principal.user.tokenVersion !== session.tokenVersion
    ) {
      await deps.sessions.destroy(sessionId);
      throw sessionExpired();
    }

    return { session, principal };
  }

  return {
    login,
    logout,
    revokeAllSessions,
    changePassword,
    requestPasswordReset,
    completePasswordReset,
    getSession,
  };
}

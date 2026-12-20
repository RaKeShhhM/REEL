import bcrypt from "bcryptjs";
import { authInput, changePasswordInput, forgotPasswordInput, resetPasswordInput } from "../utils/contracts.js";
import jwt from "jsonwebtoken";
import { createHash, randomBytes } from "node:crypto";
import User from "../models/User.js";
import RefreshSession from "../models/RefreshSession.js";
import PasswordResetToken from "../models/PasswordResetToken.js";
import { ApiError } from "../utils/ApiError.js";
import { asyncHandler } from "../utils/asyncHandler.js";
import { getAllowedOrigins } from "../config/runtimeConfig.js";

function issueToken(user) {
  return jwt.sign({ id: user._id }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "15m",
  });
}

const refreshDays = 30;
const resetTtlMs = 15 * 60 * 1000;
let dummyHashPromise;
function getDummyPasswordHash() {
  dummyHashPromise ??= bcrypt.hash(randomBytes(32).toString("hex"), 10);
  return dummyHashPromise;
}
let passwordResetMailer = null;
export function setPasswordResetMailer(fn) {
  passwordResetMailer = typeof fn === "function" ? fn : null;
}
function hashRefreshToken(token) {
  return createHash("sha256").update(token).digest("hex");
}
const refreshCookieOptions = () => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === "production",
  sameSite: "lax",
  path: "/api/auth",
});
async function issueRefreshSession(userId, res) {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + refreshDays * 86400000);
  await RefreshSession.create({ user: userId, tokenHash: hashRefreshToken(token), expiresAt });
  res.cookie("refresh_token", token, {
    ...refreshCookieOptions(),
    maxAge: refreshDays * 86400000,
  });
}
function clearRefreshCookie(res) {
  res.clearCookie("refresh_token", refreshCookieOptions());
}
async function authenticate(user, res) {
  await issueRefreshSession(user._id, res);
  return { token: issueToken(user), user: user.toSafeJSON() };
}

export const register = asyncHandler(async (req, res) => {
  const { name, email, password } = authInput(req.body, true);

  const existing = await User.findOne({ email });
  if (existing) {
    throw new ApiError(409, "An account with this email already exists.", "EMAIL_IN_USE");
  }

  const passwordHash = await User.hashPassword(password);
  let user;
  try {
    user = await User.create({ name, email, passwordHash });
  } catch (err) {
    if (err?.code === 11000) {
      throw new ApiError(409, "An account with this email already exists.", "EMAIL_IN_USE");
    }
    throw err;
  }

  res.status(201).json(await authenticate(user, res));
});

export const login = asyncHandler(async (req, res) => {
  const { email, password } = authInput(req.body);

  const user = await User.findOne({ email });
  const matches = user
    ? await user.comparePassword(password)
    : await bcrypt.compare(password, await getDummyPasswordHash()).then(() => false);
  if (!user || !matches) {
    throw new ApiError(401, "Invalid email or password", "INVALID_CREDENTIALS");
  }

  res.json(await authenticate(user, res));
});

export const refresh = asyncHandler(async (req, res) => {
  const token = req.cookies?.refresh_token;
  if (typeof token !== "string" || !token) throw new ApiError(401, "Session expired");
  const now = new Date();
  const session = await RefreshSession.findOneAndUpdate(
    {
      tokenHash: hashRefreshToken(token),
      revokedAt: { $exists: false },
      expiresAt: { $gt: now },
    },
    { $set: { revokedAt: now, lastUsedAt: now } },
  );
  if (!session) {
    clearRefreshCookie(res);
    throw new ApiError(401, "Session expired");
  }
  const user = await User.findById(session.user);
  if (!user) {
    clearRefreshCookie(res);
    throw new ApiError(401, "Session expired");
  }
  res.json(await authenticate(user, res));
});

export const logout = asyncHandler(async (req, res) => {
  const token = req.cookies?.refresh_token;
  if (typeof token === "string" && token) {
    await RefreshSession.updateOne(
      { tokenHash: hashRefreshToken(token), revokedAt: { $exists: false } },
      { $set: { revokedAt: new Date() } },
    );
  }
  clearRefreshCookie(res);
  res.status(204).end();
});

export const forgotPassword = asyncHandler(async (req, res) => {
  const { email } = forgotPasswordInput(req.body);
  const generic = { message: "If an account with that email exists, a password reset link has been sent." };
  const user = await User.findOne({ email });
  if (!user) return res.json(generic);

  const now = new Date();
  const token = randomBytes(32).toString("base64url");
  await PasswordResetToken.updateMany(
    { user: user._id, usedAt: { $exists: false } },
    { $set: { usedAt: now } },
  );
  await PasswordResetToken.create({
    user: user._id,
    tokenHash: hashRefreshToken(token),
    expiresAt: new Date(now.getTime() + resetTtlMs),
  });

  const origins = getAllowedOrigins();
  const baseUrl = Array.isArray(origins) && origins[0] ? origins[0] : "http://localhost:5173";
  const resetUrl = `${baseUrl}/reset-password?token=${encodeURIComponent(token)}`;
  if (passwordResetMailer) {
    await passwordResetMailer({ email: user.email, name: user.name, token, resetUrl });
  } else if (process.env.NODE_ENV === "development") {
    console.log(JSON.stringify({ event: "password_reset_dev_link", email: user.email, resetUrl }));
  }
  res.json(generic);
});

export const resetPassword = asyncHandler(async (req, res) => {
  const { token, password } = resetPasswordInput(req.body);
  const now = new Date();
  const record = await PasswordResetToken.findOneAndUpdate(
    {
      tokenHash: hashRefreshToken(token),
      usedAt: { $exists: false },
      expiresAt: { $gt: now },
    },
    { $set: { usedAt: now } },
  );
  if (!record) {
    throw new ApiError(400, "This password reset link is invalid or has expired.", "INVALID_RESET_TOKEN");
  }
  const user = await User.findById(record.user);
  if (!user) {
    throw new ApiError(400, "This password reset link is invalid or has expired.", "INVALID_RESET_TOKEN");
  }
  const passwordHash = await User.hashPassword(password);
  await User.updateOne({ _id: user._id }, { $set: { passwordHash } });
  await PasswordResetToken.updateMany(
    { user: user._id, usedAt: { $exists: false } },
    { $set: { usedAt: now } },
  );
  await RefreshSession.updateMany(
    { user: user._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: now } },
  );
  clearRefreshCookie(res);
  res.json({ message: "Password has been reset. Please log in with your new password." });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { currentPassword, newPassword } = changePasswordInput(req.body);
  const user = await User.findById(req.userId);
  if (!user) throw new ApiError(404, "User not found");
  if (!(await user.comparePassword(currentPassword))) {
    throw new ApiError(401, "Current password is incorrect.", "INVALID_CREDENTIALS");
  }
  user.passwordHash = await User.hashPassword(newPassword);
  await user.save();
  await RefreshSession.updateMany(
    { user: user._id, revokedAt: { $exists: false } },
    { $set: { revokedAt: new Date() } },
  );
  res.json(await authenticate(user, res));
});

export const me = asyncHandler(async (req, res) => {
  const user = await User.findById(req.userId);
  if (!user) throw new ApiError(404, "User not found");
  res.json({ user: user.toSafeJSON() });
});

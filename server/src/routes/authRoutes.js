import { Router } from "express";
import {
  changePassword,
  forgotPassword,
  login,
  logout,
  me,
  refresh,
  register,
  resetPassword,
} from "../controllers/authController.js";
import { requireAuth } from "../middleware/auth.js";
import { rateLimit } from "../middleware/rateLimit.js";

const router = Router();

router.post("/register", rateLimit({ max: 5, windowMs: 3600000 }), register);
router.post("/login", rateLimit({ max: 20, windowMs: 900000 }), login);
router.post("/forgot-password", rateLimit({ max: 5, windowMs: 3600000 }), forgotPassword);
router.post("/reset-password", rateLimit({ max: 10, windowMs: 900000 }), resetPassword);
router.post("/change-password", requireAuth, rateLimit({ max: 10, windowMs: 900000 }), changePassword);
router.get("/me", requireAuth, rateLimit({ max: 120, windowMs: 60000 }), me);
router.post("/refresh", rateLimit({ max: 30, windowMs: 900000 }), refresh);
router.post("/logout", rateLimit({ max: 30, windowMs: 900000 }), logout);

export default router;

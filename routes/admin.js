const router = require("express").Router();
const { adminLogin } = require("../controllers/authController");
const {
  changePassword,
  getReferralCode,
} = require("../controllers/adminController");
const auth = require("../middleware/auth");

// public
router.post("/login", adminLogin);

// admin only
router.put("/change-password", auth, auth.requireRole("admin"), changePassword);
router.get("/referral-code", auth, auth.requireRole("admin"), getReferralCode);

module.exports = router;

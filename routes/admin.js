
const router = require("express").Router();

const { adminLogin } = require("../controllers/authController");

const {
  changePassword,
  getReferralCode,
} = require("../controllers/adminController");

const {
  getAdminAllMemberBankDetails,
} = require("../controllers/memberController");

const auth = require("../middleware/auth");

// PUBLIC
router.post("/login", adminLogin);

// ADMIN ONLY
router.put(
  "/change-password",
  auth,
  auth.requireRole("admin"),
  changePassword
);

router.get(
  "/referral-code",
  auth,
  auth.requireRole("admin"),
  getReferralCode
);

// ADMIN: FETCH ALL MEMBERS' BANK DETAILS
router.get(
  "/members/bank-details",
  auth,
  auth.requireRole("admin"),
  getAdminAllMemberBankDetails
);

module.exports = router;

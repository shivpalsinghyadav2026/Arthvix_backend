
const router = require("express").Router();

const {
  addMember,
  getMembers,
  updateMember,
  deleteMember,
  upgradeMember,
  loginMember,
  updateMemberProfile,
  getMemberBankDetails,
  saveMemberBankDetails
} = require("../controllers/memberController");

const auth = require("../middleware/auth");

// ========================================
// PUBLIC MEMBER LOGIN
// ========================================

router.post("/login", loginMember);


// ========================================
// MEMBER DASHBOARD - EDIT PROFILE
// ========================================

router.put(
  "/profile",
  auth,
  auth.requireRole("member"),
  updateMemberProfile
);


// ========================================
// MEMBER DASHBOARD - BANK DETAILS
// ========================================

// Get own bank details
router.get(
  "/bank-details",
  auth,
  auth.requireRole("member"),
  getMemberBankDetails
);

// Save / Update own bank details
router.put(
  "/bank-details",
  auth,
  auth.requireRole("member"),
  saveMemberBankDetails
);


// ========================================
// ADMIN ONLY - MEMBER MANAGEMENT
// ========================================

router.use(auth, auth.requireRole("admin"));

router.get("/", getMembers);

router.post("/", addMember);

router.put("/:id/upgrade", upgradeMember);

router.put("/:id", updateMember);

router.delete("/:id", deleteMember);


module.exports = router;


const router = require("express").Router();

const {
  addMember,
  getMembers,
  updateMember,
  deleteMember,
  upgradeMember,
  loginMember,
} = require("../controllers/memberController");

const auth = require("../middleware/auth");

// ========================================
// MEMBER LOGIN - PUBLIC API
// ========================================

router.post("/login", loginMember);


// ========================================
// ADMIN ONLY ROUTES
// ========================================

router.use(auth, auth.requireRole("admin"));

router.get("/", getMembers);

router.post("/", addMember);

router.put("/:id/upgrade", upgradeMember);

router.put("/:id", updateMember);

router.delete("/:id", deleteMember);


module.exports = router;

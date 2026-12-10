
const router = require("express").Router();

const {
  addMember,
  getMembers,
  updateMember,
  deleteMember,
  upgradeMember,
  loginMember,
  updateMemberProfile
} = require("../controllers/memberController");

const auth = require("../middleware/auth");

// Public login
router.post("/login", loginMember);

// Member edit profile
router.put(
  "/profile",
  auth,
  auth.requireRole("member"),
  updateMemberProfile
);

// Admin only routes
router.use(auth, auth.requireRole("admin"));

router.get("/", getMembers);
router.post("/", addMember);
router.put("/:id/upgrade", upgradeMember);
router.put("/:id", updateMember);
router.delete("/:id", deleteMember);

module.exports = router;

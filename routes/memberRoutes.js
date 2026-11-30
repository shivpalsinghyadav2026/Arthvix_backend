const router = require("express").Router();
const {
  addMember,
  getMembers,
  updateMember,
  deleteMember,
  upgradeMember,
} = require("../controllers/memberController");
const auth = require("../middleware/auth");

// admin only
router.use(auth, auth.requireRole("admin"));

router.get("/", getMembers);
router.post("/", addMember);
router.put("/:id/upgrade", upgradeMember);
router.put("/:id", updateMember);
router.delete("/:id", deleteMember);

module.exports = router;

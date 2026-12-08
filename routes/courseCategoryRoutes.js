
const router = require("express").Router();

const {
  addCourseCategory
} = require("../controllers/courseCategoryController");

const auth = require("../middleware/auth");

// Admin only
router.post(
  "/",
  auth,
  auth.requireRole("admin"),
  addCourseCategory
);

module.exports = router;

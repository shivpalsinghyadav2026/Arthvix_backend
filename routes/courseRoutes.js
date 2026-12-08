
const router = require("express").Router();

const c = require("../controllers/courseController");
const auth = require("../middleware/auth");
const upload = require("../middleware/upload");

// Admin only: Add Course
router.post(
  "/",
  auth,
  auth.requireRole("admin"),
  upload("banner"),
  c.addCourse
);

// Get all courses
router.get("/", c.getAllCourses);

// Get single course
router.get("/:id", c.getCourseById);

// Admin only: Update Course
router.put(
  "/:id",
  auth,
  auth.requireRole("admin"),
  upload("banner"),
  c.updateCourse
);

// Admin only: Delete Course
router.delete(
  "/:id",
  auth,
  auth.requireRole("admin"),
  c.deleteCourse
);

module.exports = router;

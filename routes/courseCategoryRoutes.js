
const router = require("express").Router();

const {
  addCourseCategory,
  getAllCourseCategories,
  getCourseCategoryById,
  updateCourseCategory,
  deleteCourseCategory
} = require("../controllers/courseCategoryController");

const auth = require("../middleware/auth");

// GET ALL
router.get("/", getAllCourseCategories);

// GET SINGLE
router.get("/:id", getCourseCategoryById);

// ADD
router.post(
  "/",
  auth,
  auth.requireRole("admin"),
  addCourseCategory
);

// UPDATE
router.put(
  "/:id",
  auth,
  auth.requireRole("admin"),
  updateCourseCategory
);

// DELETE
router.delete(
  "/:id",
  auth,
  auth.requireRole("admin"),
  deleteCourseCategory
);

module.exports = router;

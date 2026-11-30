const router = require("express").Router();
const c = require("../controllers/sliderController");
const auth = require("../middleware/auth");
const upload = require("../middleware/upload");

// public: show sliders on the homepage
router.get("/", c.getSliders);
router.get("/:id", c.getSlider);

// admin only: add / edit / delete
router.post(
  "/",
  auth,
  auth.requireRole("admin"),
  upload("image"),
  c.createSlider,
);
router.put(
  "/:id",
  auth,
  auth.requireRole("admin"),
  upload("image"),
  c.updateSlider,
);
router.delete("/:id", auth, auth.requireRole("admin"), c.deleteSlider);

module.exports = router;

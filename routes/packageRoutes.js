const router = require("express").Router();
const { getPackages } = require("../controllers/packageController");

// public: used by the "Select Package" dropdown
router.get("/", getPackages);

module.exports = router;

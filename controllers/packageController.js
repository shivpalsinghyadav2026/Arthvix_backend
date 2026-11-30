const Package = require("../models/package");

// GET /api/packages  (?status=active for the dropdown)
exports.getPackages = async (req, res) => {
  try {
    const filter = req.query.status ? { status: req.query.status } : {};
    const packages = await Package.find(filter).sort({ price: 1 });
    res.json(packages);
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

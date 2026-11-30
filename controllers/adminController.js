const User = require("../models/user");
const { ensureAdminReferral } = require("../utils/referral");

// GET /api/admin/referral-code
exports.getReferralCode = async (req, res) => {
  try {
    const referralCode = await ensureAdminReferral(req.user);
    res.json({ referralCode, name: req.user.name });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

// PUT /api/admin/change-password
exports.changePassword = async (req, res) => {
  try {
    const { newPassword, confirmPassword } = req.body;

    if (!newPassword || !confirmPassword) {
      return res
        .status(400)
        .json({ message: "New password and confirm password are required" });
    }
    if (newPassword.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters" });
    }
    if (newPassword !== confirmPassword) {
      return res.status(400).json({ message: "Passwords do not match" });
    }

    // password has select:false in the model, so ask for it explicitly
    const user = await User.findById(req.user._id).select("+password");
    if (!user) return res.status(404).json({ message: "User not found" });

    if (await user.comparePassword(newPassword)) {
      return res
        .status(400)
        .json({
          message: "New password must be different from the current one",
        });
    }

    user.password = newPassword; // the pre('save') hook in the model hashes it
    await user.save();

    res.json({ message: "Password changed successfully" });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

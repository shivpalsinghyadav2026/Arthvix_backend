const User = require("../models/user");
const Member = require("../models/member");

// unique across BOTH admins and members
const generateUniqueCode = async (prefix) => {
  for (let i = 0; i < 10; i++) {
    const code = prefix + Math.floor(100000 + Math.random() * 900000);
    const [inUsers, inMembers] = await Promise.all([
      User.exists({ referralCode: code }),
      Member.exists({ referralCode: code }),
    ]);
    if (!inUsers && !inMembers) return code;
  }
  throw new Error("Could not generate a unique referral code");
};

// returns the admin's ONE permanent code, creating it only the first time
const ensureAdminReferral = async (adminUser) => {
  const current = await User.findById(adminUser._id).select("referralCode");
  if (current && current.referralCode) return current.referralCode;

  const code = await generateUniqueCode("ADM");
  const updated = await User.findOneAndUpdate(
    {
      _id: adminUser._id,
      $or: [{ referralCode: { $exists: false } }, { referralCode: null }],
    },
    { $set: { referralCode: code } },
    { returnDocument: "after" },
  );

  // another request may have saved a code at the same moment, so re-read
  const saved =
    updated || (await User.findById(adminUser._id).select("referralCode"));
  if (!saved || !saved.referralCode) {
    throw new Error(
      "referralCode is not in the User model, so it cannot be saved",
    );
  }
  return saved.referralCode;
};

module.exports = { generateUniqueCode, ensureAdminReferral };

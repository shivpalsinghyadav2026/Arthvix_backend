
const { encryptBankValue, decryptBankValue } = require("../utils/bankValues");
const Member = require("../models/member");
const Package = require("../models/package");
const User = require("../models/user");
const { createAccount, memberLogin } = require("./authController");

exports.loginMember = memberLogin;
exports.addMember = (req, res) => createAccount(req, res, req.user);

exports.getMembers = async (req, res) => {
  try {
    const search = (req.query.search || "").trim();

    let filter = {};

    if (search) {
      const safe = search.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      const rx = new RegExp(safe, "i");

      filter = {
        $or: [
          { name: rx },
          { email: rx },
          { phone: rx },
          { referralCode: rx },
          { memberId: rx },
        ],
      };
    }

    const [total, members] = await Promise.all([
      Member.countDocuments(filter),

      Member.find(filter)
        .populate("package", "name price")
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    const sponsorIds = [
      ...new Set(
        members
          .map((m) => m.referredBy)
          .filter(Boolean)
          .map(String)
      ),
    ];

    const [sponsorUsers, sponsorMembers] = await Promise.all([
      User.find({ _id: { $in: sponsorIds } })
        .select("name referralCode")
        .lean(),

      Member.find({ _id: { $in: sponsorIds } })
        .select("name referralCode")
        .lean(),
    ]);

    const sponsorMap = {};

    [...sponsorUsers, ...sponsorMembers].forEach((s) => {
      sponsorMap[String(s._id)] = s;
    });

    return res.json({
      total,

      members: members.map((m) => {
        const sponsor = m.referredBy
          ? sponsorMap[String(m.referredBy)]
          : null;

        return {
          _id: m._id,
          memberId: m.memberId,
          name: m.name,
          email: m.email,
          phone: m.phone,
          state: m.state,
          referralCode: m.referralCode,
          referral_id: m.referral_id || m.referralCode,
          added_by: m.added_by || "",
          referredByCode: sponsor ? sponsor.referralCode || "-" : "-",
          referredByName: sponsor ? sponsor.name : "-",
          packageId: m.package ? m.package._id : null,
          packageName: m.package ? m.package.name : "-",
          paidAmount: m.package ? m.package.price : 0,
          status: m.status,
          joinedAt: m.createdAt,
        };
      }),
    });

  } catch (err) {
    return res.status(500).json({
      message: err.message,
    });
  }
};


// ========================================
// UPDATE MEMBER API
// PUT /api/members/:id
// ========================================

exports.updateMember = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      state,
      status,
      password,
    } = req.body;

    const member = await Member.findById(req.params.id);

    if (!member) {
      return res.status(404).json({
        message: "Member not found",
      });
    }

    if (name !== undefined) {
      if (!name.trim()) {
        return res.status(400).json({
          message: "Name is required",
        });
      }

      member.name = name.trim();
    }

    if (email !== undefined) {
      const newEmail = email.trim().toLowerCase();

      if (!newEmail) {
        return res.status(400).json({
          message: "Email is required",
        });
      }

      const taken = await Member.findOne({
        email: newEmail,
        _id: { $ne: member._id },
      });

      if (taken || await User.exists({ email: newEmail })) {
        return res.status(409).json({
          message: "Email is already registered",
        });
      }

      member.email = newEmail;
    }

    if (phone !== undefined) {
      if (!/^[0-9]{10}$/.test(phone)) {
        return res.status(400).json({
          message: "Phone must be a 10-digit number",
        });
      }

      const taken = await Member.findOne({
        phone,
        _id: { $ne: member._id },
      });

      if (taken || await User.exists({ phone })) {
        return res.status(409).json({
          message: "Mobile number is already registered",
        });
      }

      member.phone = phone;
    }

    if (state !== undefined) {
      if (!state.trim()) {
        return res.status(400).json({
          message: "State is required",
        });
      }

      member.state = state.trim();
    }

    if (status !== undefined) {
      if (!["active", "inactive"].includes(status)) {
        return res.status(400).json({
          message: "Invalid status",
        });
      }

      member.status = status;
    }

    if (password) {
      if (password.length < 6) {
        return res.status(400).json({
          message: "Password must be at least 6 characters",
        });
      }

      member.password = password;
    }

    await member.save();

    return res.json({
      message: "Member updated successfully",

      member: {
        _id: member._id,
        name: member.name,
        email: member.email,
        phone: member.phone,
        state: member.state,
        status: member.status,
      },
    });

  } catch (err) {
    return res.status(400).json({
      message: err.message,
    });
  }
};


// ========================================
// DELETE MEMBER API
// DELETE /api/members/:id
// ========================================

exports.deleteMember = async (req, res) => {
  try {
    const member = await Member.findById(req.params.id);

    if (!member) {
      return res.status(404).json({
        message: "Member not found",
      });
    }

    const downline = await Member.countDocuments({
      referredBy: member._id,
      referredByModel: "Member",
    });

    if (downline > 0) {
      return res.status(400).json({
        message: `Cannot delete: ${member.name} has ${downline} member(s) under them`,
      });
    }

    if (!(await Member.deleteOne({ _id: member._id, withdrawalVersion: { $exists: false } })).deletedCount)
      return res.status(409).json({ message: "Keep members with withdrawal history. Deactivate instead." });

    return res.json({
      message: `${member.name} deleted successfully`,
    });

  } catch (err) {
    return res.status(400).json({
      message: err.message,
    });
  }
};


// ========================================
// UPGRADE MEMBER API
// PUT /api/members/:id/upgrade
// ========================================

exports.upgradeMember = async (req, res) => {
  try {
    const { packageId } = req.body;

    if (!packageId) {
      return res.status(400).json({
        message: "Please select a package",
      });
    }

    const member = await Member.findById(req.params.id).populate(
      "package",
      "name price"
    );

    if (!member) {
      return res.status(404).json({
        message: "Member not found",
      });
    }

    const newPkg = await Package.findById(packageId);

    if (!newPkg || newPkg.status !== "active") {
      return res.status(400).json({
        message: "Selected package is not available",
      });
    }

    if (
      member.package &&
      String(member.package._id) === String(newPkg._id)
    ) {
      return res.status(400).json({
        message: "Member is already on this package",
      });
    }

    if (member.package && newPkg.price <= member.package.price) {
      return res.status(400).json({
        message: "Choose a higher-priced package to upgrade",
      });
    }

    const oldName = member.package
      ? member.package.name
      : "-";

    member.package = newPkg._id;

    await member.save();

    return res.json({
      message: `Upgraded from ${oldName} to ${newPkg.name}`,

      member: {
        _id: member._id,
        packageId: newPkg._id,
        packageName: newPkg.name,
        paidAmount: newPkg.price,
      },
    });

  } catch (err) {
    return res.status(400).json({
      message: err.message,
    });
  }
};


// ========================================
// MEMBER EDIT PROFILE
// ========================================

exports.updateMemberProfile = async (req, res) => {
  try {
    const { name, email, phone, state, password } = req.body;

    const member = await Member.findById(req.user._id).select("+password");

    if (!member) {
      return res.status(404).json({
        message: "Member not found"
      });
    }

    if (email && email.toLowerCase().trim() !== member.email) {
      const existingEmail = await Member.findOne({
        email: email.toLowerCase().trim(),
        _id: { $ne: member._id }
      });

      if (existingEmail || await User.exists({ email: email.toLowerCase().trim() })) {
        return res.status(400).json({
          message: "Email already registered"
        });
      }

      member.email = email;
    }

    if (phone && phone !== member.phone) {
      if (!/^[0-9]{10}$/.test(phone)) {
        return res.status(400).json({
          message: "Enter a valid 10-digit phone number"
        });
      }

      const existingPhone = await Member.findOne({
        phone,
        _id: { $ne: member._id }
      });

      if (existingPhone || await User.exists({ phone })) {
        return res.status(400).json({
          message: "Phone number already registered"
        });
      }

      member.phone = phone;
    }

    if (name !== undefined) member.name = name;
    if (state !== undefined) member.state = state;

    if (password) {
      if (password.length < 6) {
        return res.status(400).json({
          message: "Password must be at least 6 characters"
        });
      }

      member.password = password;
    }

    await member.save();

    res.status(200).json({
      message: "Profile updated successfully",
      member: {
        _id: member._id,
        memberId: member.memberId,
        name: member.name,
        email: member.email,
        phone: member.phone,
        state: member.state,
        referralCode: member.referralCode,
        package: member.package,
        status: member.status
      }
    });

  } catch (error) {
    res.status(500).json({
      message: error.message
    });
  }
};


// ========================================
// BANK DETAILS ENCRYPTION
// ========================================




// ========================================
// GET MEMBER BANK DETAILS
// GET /api/members/bank-details
// ========================================

const { completeKyc } = require("../services/kyc");
exports.getMemberBankDetails = async (req, res) => {
  try {
    // Selecting bankDetails together with its children causes a MongoDB path collision.
    const member = await Member.findById(req.user._id).select("bankDetails");

    if (!member) {
      return res.status(404).json({
        success: false,
        message: "Member not found"
      });
    }

    const bank = member.bankDetails || {};

    let accountNumber = "";
    let panNumber = "";
    let bankDetailsWarning = "";
    try {
      accountNumber = decryptBankValue(bank.accountNumberEncrypted);
      panNumber = decryptBankValue(bank.panNumberEncrypted);
    } catch (decryptError) {
      console.error("Member KYC bank field decryption failed:", decryptError.message);
      bankDetailsWarning = "KYC status is available, but some bank details could not be loaded.";
    }
    const incomplete = bank.kycStatus === "approved" && !completeKyc(bank);
    const kycStatus = incomplete ? "not_submitted" : bank.kycStatus || "not_submitted";
    const kycMessages = {
      not_submitted: "Please submit your KYC details.",
      pending: "Your KYC is under review by our team.",
      approved: "Your KYC has been approved.",
      rejected: "Your KYC was rejected. Please update your details and submit again."
    };

    return res.status(200).json({
      success: true,
      message: "Bank details fetched successfully",
      kycReview: {
        status: kycStatus,
        message: kycMessages[kycStatus] || kycMessages.not_submitted,
        isApproved: kycStatus === "approved",
        canResubmit: ["not_submitted", "rejected"].includes(kycStatus),
        rejectionReason: kycStatus === "rejected" ? (bank.kycRejectionReason || "") : ""
      },
      ...(bankDetailsWarning && { bankDetailsWarning }),
      bankDetails: {
        kycContactNumber: bank.kycContactNumber || "",
        accountType: bank.accountType || "savings",
        bankName: bank.bankName || "",
        accountHolderName: bank.accountHolderName || "",
        accountNumber: accountNumber,
        ifscCode: bank.ifscCode || "",
        panNumber: panNumber,
        upiId: bank.upiId || "",
        passbookPhoto: bank.passbookPhoto || "",
        kycStatus,
        kycRejectionReason: bank.kycRejectionReason || "",
        updatedAt: bank.updatedAt || null
      }
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// ========================================
// SAVE / UPDATE MEMBER BANK DETAILS
// PUT /api/members/bank-details
// ========================================

exports.saveMemberBankDetails = async (req, res) => {
  try {
    const {
      kycContactNumber,
      accountType,
      bankName,
      accountHolderName,
      accountNumber,
      confirmAccountNumber,
      ifscCode,
      panNumber,
      upiId,
      passbookPhoto
    } = req.body;

    if (
      !kycContactNumber ||
      !accountType ||
      !bankName?.trim() ||
      !accountHolderName?.trim() ||
      !accountNumber ||
      !confirmAccountNumber ||
      !ifscCode ||
      !panNumber
    ) {
      return res.status(400).json({
        success: false,
        message: "Please fill all required bank details"
      });
    }

    if (!/^[0-9]{10}$/.test(kycContactNumber)) {
      return res.status(400).json({
        success: false,
        message: "KYC contact number must be 10 digits"
      });
    }

    if (!["savings", "current"].includes(accountType)) {
      return res.status(400).json({
        success: false,
        message: "Account type must be savings or current"
      });
    }

    if (!/^[0-9]{9,18}$/.test(accountNumber)) {
      return res.status(400).json({
        success: false,
        message: "Invalid account number"
      });
    }

    if (accountNumber !== confirmAccountNumber) {
      return res.status(400).json({
        success: false,
        message: "Account numbers do not match"
      });
    }

    if (!/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifscCode.toUpperCase())) {
      return res.status(400).json({
        success: false,
        message: "Invalid IFSC code"
      });
    }

    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(panNumber.toUpperCase())) {
      return res.status(400).json({
        success: false,
        message: "Invalid PAN number"
      });
    }

    const member = await Member.findById(req.user._id);

    if (!member) {
      return res.status(404).json({
        success: false,
        message: "Member not found"
      });
    }

    member.bankDetails = {
      kycContactNumber,
      accountType,
      bankName: bankName.trim(),
      accountHolderName: accountHolderName.trim(),
      accountNumberEncrypted: encryptBankValue(accountNumber),
      ifscCode: ifscCode.toUpperCase(),
      panNumberEncrypted: encryptBankValue(panNumber.toUpperCase()),
      upiId: upiId || "",
      passbookPhoto: req.file
        ? `/uploads/${req.file.filename}`
        : passbookPhoto || member.bankDetails?.passbookPhoto || "",
      kycStatus: "pending",
      kycRejectionReason: "",
      kycReviewedAt: null,
      kycReviewedBy: null,
      updatedAt: new Date()
    };

    await member.save();

    return res.status(200).json({
      success: true,
      message: "KYC submitted for admin review",
      kycReview: {
        status: "pending",
        message: "Your KYC is under review by our team.",
        isApproved: false,
        canResubmit: false,
        rejectionReason: ""
      }
    });

  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};


// ========================================
// ADMIN GET MEMBER BANK DETAILS
// GET /api/admin/members/:id/bank-details
// ========================================

exports.getAdminAllMemberBankDetails = async (req, res) => {
  try {
    const members = await Member.find({})
      .select(
        "memberId name email phone " +
        "bankDetails.kycContactNumber " +
        "bankDetails.accountType " +
        "bankDetails.bankName " +
        "bankDetails.accountHolderName " +
        "bankDetails.ifscCode " +
        "bankDetails.upiId " +
        "bankDetails.passbookPhoto " +
        "bankDetails.kycStatus " +
        "bankDetails.kycRejectionReason " +
        "bankDetails.kycReviewedAt " +
        "bankDetails.updatedAt " +
        "+bankDetails.accountNumberEncrypted " +
        "+bankDetails.panNumberEncrypted"
      )
      .lean();

    const bankDetails = members.map((member) => {
      const bank = member.bankDetails || {};
      const submitted = Boolean(bank.accountNumberEncrypted && bank.panNumberEncrypted);
      const kycStatus = submitted ? (bank.kycStatus || "pending") : "not_submitted";

      return {
        _id: member._id,
        memberId: member.memberId || "",
        name: member.name || "",
        email: member.email || "",
        phone: member.phone || "",

        bankDetails: {
          kycContactNumber: bank.kycContactNumber || "",
          accountType: bank.accountType || "",
          bankName: bank.bankName || "",
          accountHolderName: bank.accountHolderName || "",

          accountNumber: decryptBankValue(
            bank.accountNumberEncrypted
          ),

          ifscCode: bank.ifscCode || "",

          panNumber: decryptBankValue(
            bank.panNumberEncrypted
          ),

          upiId: bank.upiId || "",
          passbookPhoto: bank.passbookPhoto || "",
          kycStatus,
          kycRejectionReason: bank.kycRejectionReason || "",
          kycReviewedAt: bank.kycReviewedAt || null,
          updatedAt: bank.updatedAt || null
        }
      };
    }).filter((member) => member.bankDetails.kycStatus !== "not_submitted");

    const dashboard = {
      totalKyc: bankDetails.length,
      approvedKyc: bankDetails.filter((member) => member.bankDetails.kycStatus === "approved").length,
      pendingKyc: bankDetails.filter((member) => member.bankDetails.kycStatus === "pending").length,
      rejectedKyc: bankDetails.filter((member) => member.bankDetails.kycStatus === "rejected").length
    };

    return res.status(200).json({
      success: true,
      message: "All members bank details fetched successfully",
      total: dashboard.totalKyc,
      dashboard,
      members: bankDetails
    });

  } catch (error) {
    console.error("Admin all bank details error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch all members bank details",
      error: error.message
    });
  }
};

// ADMIN APPROVE / REJECT MEMBER KYC
exports.reviewMemberKyc = async (req, res) => {
  try {
    const { status, reason = "" } = req.body;
    if (!["approved", "rejected"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "KYC status must be approved or rejected"
      });
    }

    const member = await Member.findById(req.params.memberId)
      .select("memberId name email bankDetails");

    if (!member) {
      return res.status(404).json({ success: false, message: "Member not found" });
    }
    if (!member.bankDetails?.accountNumberEncrypted || !member.bankDetails?.panNumberEncrypted) {
      return res.status(404).json({ success: false, message: "Member has not submitted KYC" });
    }

    if (status === "approved" && !completeKyc(member.bankDetails)) {
      return res.status(409).json({ success: false, message: "Complete bank and PAN details are required before approval." });
    }
    member.$where = { "bankDetails.updatedAt": member.bankDetails.updatedAt ?? null };
    member.bankDetails.kycStatus = status;
    member.bankDetails.kycRejectionReason = status === "rejected" && typeof reason === "string" ? reason.trim() : "";
    member.bankDetails.kycReviewedAt = new Date();
    member.bankDetails.kycReviewedBy = req.user._id;
    await member.save();

    return res.status(200).json({
      success: true,
      message: `KYC ${status} successfully`,
      data: {
        memberId: member.memberId,
        name: member.name,
        email: member.email,
        kycStatus: member.bankDetails.kycStatus,
        kycRejectionReason: member.bankDetails.kycRejectionReason,
        kycReviewedAt: member.bankDetails.kycReviewedAt
      }
    });
  } catch (error) {
    return res.status(500).json({ success: false, message: error.message });
  }
};

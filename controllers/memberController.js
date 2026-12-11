
const crypto = require("crypto");
const Member = require("../models/member");
const Package = require("../models/package");
const User = require("../models/user");
const jwt = require("jsonwebtoken");

const {
  generateUniqueCode,
  ensureAdminReferral,
} = require("../utils/referral");

// ========================================
// GENERATE UNIQUE MEMBER ID
// ========================================

const generateMemberId = async () => {
  for (let i = 0; i < 10; i++) {
    const id = "ARB" + Math.floor(100000 + Math.random() * 900000);

    if (!(await Member.exists({ memberId: id }))) {
      return id;
    }
  }

  throw new Error("Could not generate a unique member id");
};


// ========================================
// MEMBER LOGIN API
// POST /api/members/login
// ========================================

exports.loginMember = async (req, res) => {
  try {
    const { phone, password } = req.body;

    if (!phone || !password) {
      return res.status(400).json({
        message: "Mobile number and password are required",
      });
    }

    if (!/^[0-9]{10}$/.test(phone)) {
      return res.status(400).json({
        message: "Please enter a valid 10-digit mobile number",
      });
    }

    const member = await Member.findOne({ phone }).select("+password");

    if (!member) {
      return res.status(401).json({
        message: "Invalid mobile number or password",
      });
    }

    const isMatch = await member.comparePassword(password);

    if (!isMatch) {
      return res.status(401).json({
        message: "Invalid mobile number or password",
      });
    }

    if (member.status !== "active") {
      return res.status(403).json({
        message: "Your account is inactive. Please contact admin.",
      });
    }

    const token = jwt.sign(
      {
        id: member._id,
        role: "member",
      },
      process.env.JWT_SECRET,
      {
        expiresIn: "7d",
      }
    );

    return res.status(200).json({
      message: "Member login successful",
      token,
      member: {
        _id: member._id,
        memberId: member.memberId,
        name: member.name,
        email: member.email,
        phone: member.phone,
        state: member.state,
        referralCode: member.referralCode,
        package: member.package,
        status: member.status,
      },
    });

  } catch (err) {
    return res.status(500).json({
      message: err.message,
    });
  }
};


// ========================================
// ADD MEMBER API
// POST /api/members
// ========================================

exports.addMember = async (req, res) => {
  try {
    const {
      name,
      email,
      phone,
      state,
      password,
      packageId,
      referralCode,
    } = req.body;

    if (!name || !email || !phone || !state || !password || !packageId) {
      return res.status(400).json({
        message: "All required fields must be filled",
      });
    }

    if (!/^[0-9]{10}$/.test(phone)) {
      return res.status(400).json({
        message: "Phone must be a 10-digit number",
      });
    }

    if (password.length < 6) {
      return res.status(400).json({
        message: "Password must be at least 6 characters",
      });
    }

    if (await Member.findOne({ email: email.toLowerCase() })) {
      return res.status(409).json({
        message: "Email is already registered",
      });
    }

    if (await Member.findOne({ phone })) {
      return res.status(409).json({
        message: "Mobile number is already registered",
      });
    }

    const pkg = await Package.findById(packageId);

    if (!pkg || pkg.status !== "active") {
      return res.status(400).json({
        message: "Selected package is not available",
      });
    }

    const adminCode = await ensureAdminReferral(req.user);

    const code = (referralCode || "").trim().toUpperCase();

    let sponsorId = req.user._id;
    let sponsorModel = "user";
    let sponsorName = req.user.name;

    if (code && code !== adminCode) {
      const sponsor = await Member.findOne({
        referralCode: code,
      });

      if (!sponsor) {
        return res.status(400).json({
          message: "Invalid referral code",
        });
      }

      sponsorId = sponsor._id;
      sponsorModel = "Member";
      sponsorName = sponsor.name;
    }

    const member = await Member.create({
      memberId: await generateMemberId(),
      referralCode: await generateUniqueCode("REF"),
      name,
      email,
      phone,
      state,
      password,
      package: pkg._id,
      referredBy: sponsorId,
      referredByModel: sponsorModel,
      paymentMode: "cash",
    });

    return res.status(201).json({
      message: "Member added successfully",
      member: {
        id: member._id,
        memberId: member.memberId,
        name: member.name,
        email: member.email,
        phone: member.phone,
        referralCode: member.referralCode,
        package: pkg.name,
        sponsor: sponsorName,
      },
    });

  } catch (err) {
    return res.status(400).json({
      message: err.message,
    });
  }
};


// ========================================
// GET ALL MEMBERS API
// GET /api/members
// ========================================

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

      if (taken) {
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

      if (taken) {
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

    await member.deleteOne();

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

      if (existingEmail) {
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

      if (existingPhone) {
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

const encryptBankValue = (value) => {
  if (!value) return "";

  const key = Buffer.from(process.env.BANK_ENCRYPTION_KEY, "hex");

  if (key.length !== 32) {
    throw new Error("BANK_ENCRYPTION_KEY must be a 64-character hex key");
  }

  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);

  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final()
  ]);

  const authTag = cipher.getAuthTag();

  return [
    iv.toString("hex"),
    authTag.toString("hex"),
    encrypted.toString("hex")
  ].join(":");
};


const decryptBankValue = (encryptedValue) => {
  if (!encryptedValue) return "";

  const key = Buffer.from(process.env.BANK_ENCRYPTION_KEY, "hex");

  if (key.length !== 32) {
    throw new Error("BANK_ENCRYPTION_KEY must be a 64-character hex key");
  }

  const [ivHex, authTagHex, encryptedHex] = encryptedValue.split(":");

  const decipher = crypto.createDecipheriv(
    "aes-256-gcm",
    key,
    Buffer.from(ivHex, "hex")
  );

  decipher.setAuthTag(Buffer.from(authTagHex, "hex"));

  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encryptedHex, "hex")),
    decipher.final()
  ]);

  return decrypted.toString("utf8");
};


// ========================================
// GET MEMBER BANK DETAILS
// GET /api/members/bank-details
// ========================================

exports.getMemberBankDetails = async (req, res) => {
  try {
    const member = await Member.findById(req.user._id).select(
      "bankDetails +bankDetails.accountNumberEncrypted +bankDetails.panNumberEncrypted"
    );

    if (!member) {
      return res.status(404).json({
        success: false,
        message: "Member not found"
      });
    }

    const bank = member.bankDetails || {};

    const accountNumber = decryptBankValue(
      bank.accountNumberEncrypted
    );

    const panNumber = decryptBankValue(
      bank.panNumberEncrypted
    );

    return res.status(200).json({
      success: true,
      message: "Bank details fetched successfully",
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
      !bankName ||
      !accountHolderName ||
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
      passbookPhoto: passbookPhoto || "",
      updatedAt: new Date()
    };

    await member.save();

    return res.status(200).json({
      success: true,
      message: "Bank details saved successfully"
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

exports.getAdminMemberBankDetails = async (req, res) => {
  try {
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({
        success: false,
        message: "Member ID is required"
      });
    }

    if (!crypto.randomUUID) {
      // No action needed; compatibility check only.
    }

    const member = await Member.findById(id).select(
  "memberId name email phone " +
  "bankDetails.kycContactNumber " +
  "bankDetails.accountType " +
  "bankDetails.bankName " +
  "bankDetails.accountHolderName " +
  "bankDetails.ifscCode " +
  "bankDetails.upiId " +
  "bankDetails.passbookPhoto " +
  "bankDetails.updatedAt " +
  "+bankDetails.accountNumberEncrypted " +
  "+bankDetails.panNumberEncrypted"
);

    if (!member) {
      return res.status(404).json({
        success: false,
        message: "Member not found"
      });
    }

    const bank = member.bankDetails || {};

    // Decrypt full account number and PAN number
    const accountNumber = decryptBankValue(
      bank.accountNumberEncrypted
    );

    const panNumber = decryptBankValue(
      bank.panNumberEncrypted
    );

    return res.status(200).json({
      success: true,
      message: "Member bank details fetched successfully",

      member: {
        _id: member._id,
        memberId: member.memberId || "",
        name: member.name || "",
        email: member.email || "",
        phone: member.phone || ""
      },

      bankDetails: {
        kycContactNumber: bank.kycContactNumber || "",
        accountType: bank.accountType || "",
        bankName: bank.bankName || "",
        accountHolderName: bank.accountHolderName || "",
        accountNumber: accountNumber,
        ifscCode: bank.ifscCode || "",
        panNumber: panNumber,
        upiId: bank.upiId || "",
        passbookPhoto: bank.passbookPhoto || "",
        updatedAt: bank.updatedAt || null
      }
    });

  } catch (error) {
  console.error("Admin bank details error:", error);

  return res.status(500).json({
    success: false,
    message: "Unable to fetch member bank details",
    error: error.message
  });
}
};

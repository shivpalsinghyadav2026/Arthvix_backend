const Member = require("../models/member");
const Package = require("../models/package");
const User = require("../models/user");
const {
  generateUniqueCode,
  ensureAdminReferral,
} = require("../utils/referral");

// unique member id like ARB123456
const generateMemberId = async () => {
  for (let i = 0; i < 10; i++) {
    const id = "ARB" + Math.floor(100000 + Math.random() * 900000);
    if (!(await Member.exists({ memberId: id }))) return id;
  }
  throw new Error("Could not generate a unique member id");
};

// POST /api/members  (admin only)
exports.addMember = async (req, res) => {
  try {
    const { name, email, phone, state, password, packageId, referralCode } =
      req.body;

    if (!name || !email || !phone || !state || !password || !packageId) {
      return res
        .status(400)
        .json({ message: "All required fields must be filled" });
    }
    if (!/^[0-9]{10}$/.test(phone)) {
      return res
        .status(400)
        .json({ message: "Phone must be a 10-digit number" });
    }
    if (password.length < 6) {
      return res
        .status(400)
        .json({ message: "Password must be at least 6 characters" });
    }

    if (await Member.findOne({ email: email.toLowerCase() })) {
      return res.status(409).json({ message: "Email is already registered" });
    }

    const pkg = await Package.findById(packageId);
    if (!pkg || pkg.status !== "active") {
      return res
        .status(400)
        .json({ message: "Selected package is not available" });
    }

    const adminCode = await ensureAdminReferral(req.user);

    const code = (referralCode || "").trim().toUpperCase();
    let sponsorId = req.user._id;
    let sponsorModel = "user";
    let sponsorName = req.user.name;

    if (code && code !== adminCode) {
      const sponsor = await Member.findOne({ referralCode: code });
      if (!sponsor) {
        return res.status(400).json({ message: "Invalid referral code" });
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

    res.status(201).json({
      message: "Member added successfully",
      member: {
        id: member._id,
        memberId: member.memberId,
        name: member.name,
        email: member.email,
        referralCode: member.referralCode,
        package: pkg.name,
        sponsor: sponsorName,
      },
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// GET /api/members?search=...  (admin only)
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
      Member.countDocuments(),
      Member.find(filter)
        .populate("package", "name price")
        .sort({ createdAt: -1 })
        .lean(),
    ]);

    // look up sponsors directly, from both collections
    const sponsorIds = [
      ...new Set(
        members
          .map((m) => m.referredBy)
          .filter(Boolean)
          .map(String),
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

    res.json({
      total,
      members: members.map((m) => {
        const sponsor = m.referredBy ? sponsorMap[String(m.referredBy)] : null;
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
    res.status(500).json({ message: err.message });
  }
};

// PUT /api/members/:id  (admin only) - edit details
exports.updateMember = async (req, res) => {
  try {
    const { name, email, phone, state, status, password } = req.body;

    const member = await Member.findById(req.params.id);
    if (!member) return res.status(404).json({ message: "Member not found" });

    if (name !== undefined) {
      if (!name.trim())
        return res.status(400).json({ message: "Name is required" });
      member.name = name.trim();
    }

    if (email !== undefined) {
      const newEmail = email.trim().toLowerCase();
      if (!newEmail)
        return res.status(400).json({ message: "Email is required" });
      const taken = await Member.findOne({
        email: newEmail,
        _id: { $ne: member._id },
      });
      if (taken)
        return res.status(409).json({ message: "Email is already registered" });
      member.email = newEmail;
    }

    if (phone !== undefined) {
      if (!/^[0-9]{10}$/.test(phone)) {
        return res
          .status(400)
          .json({ message: "Phone must be a 10-digit number" });
      }
      member.phone = phone;
    }

    if (state !== undefined) {
      if (!state.trim())
        return res.status(400).json({ message: "State is required" });
      member.state = state.trim();
    }

    if (status !== undefined) {
      if (!["active", "inactive"].includes(status)) {
        return res.status(400).json({ message: "Invalid status" });
      }
      member.status = status;
    }

    if (password) {
      if (password.length < 6) {
        return res
          .status(400)
          .json({ message: "Password must be at least 6 characters" });
      }
      member.password = password;
    }

    await member.save();

    res.json({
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
    res.status(400).json({ message: err.message });
  }
};

// DELETE /api/members/:id  (admin only)
exports.deleteMember = async (req, res) => {
  try {
    const member = await Member.findById(req.params.id);
    if (!member) return res.status(404).json({ message: "Member not found" });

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
    res.json({ message: `${member.name} deleted successfully` });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

// PUT /api/members/:id/upgrade  (admin only)
exports.upgradeMember = async (req, res) => {
  try {
    const { packageId } = req.body;
    if (!packageId) {
      return res.status(400).json({ message: "Please select a package" });
    }

    const member = await Member.findById(req.params.id).populate(
      "package",
      "name price",
    );
    if (!member) return res.status(404).json({ message: "Member not found" });

    const newPkg = await Package.findById(packageId);
    if (!newPkg || newPkg.status !== "active") {
      return res
        .status(400)
        .json({ message: "Selected package is not available" });
    }

    if (member.package && String(member.package._id) === String(newPkg._id)) {
      return res
        .status(400)
        .json({ message: "Member is already on this package" });
    }
    if (member.package && newPkg.price <= member.package.price) {
      return res
        .status(400)
        .json({ message: "Choose a higher-priced package to upgrade" });
    }

    const oldName = member.package ? member.package.name : "-";
    member.package = newPkg._id;
    await member.save();

    res.json({
      message: `Upgraded from ${oldName} to ${newPkg.name}`,
      member: {
        _id: member._id,
        packageId: newPkg._id,
        packageName: newPkg.name,
        paidAmount: newPkg.price,
      },
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

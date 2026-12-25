const CoursePurchase = require("../models/coursePurchase");

const activePurchase = { status: { $in: ["paid", "partially_refunded"] }, amount: { $gt: 0 } };

async function hasPurchase(id, role, { session, at } = {}) {
  const query = CoursePurchase.exists({
    ...activePurchase, buyerId: id, buyerRole: role,
    ...(at && { paidAt: { $lte: at } })
  });
  if (session) query.session(session);
  return Boolean(await query);
}

async function requirePurchase(req, res, next) {
  if (req.user.role === "admin" || await hasPurchase(req.user._id, req.user.role)) return next();
  return res.json({
    success: true, locked: true, total: 0, totalGenealogyMembers: 0,
    totalGenealogyAccounts: 0, generations: [], generationCounts: [], tree: null, data: []
  });
}

const { kycBlock } = require("./kyc");
function payoutStatus(active, bank, net) {
  if (!active) return "Course purchase required";
  const blocked = kycBlock(bank);
  if (blocked) return blocked;
  return net > 0 ? "Eligible for review" : "No available balance";
}

module.exports = { activePurchase, hasPurchase, requirePurchase, payoutStatus };

const Member = require("../models/member");
const User = require("../models/user");
const { MAX_LEVEL } = require("./levelPlan");

const identity = (role, id) => role + ":" + id;

// Batch a whole sponsor chain or directory page. Use the same referral-code
// precedence as resolveSponsorChain, falling back to legacy object references.
async function levelProgress(roots, { session, at } = {}) {
  const sponsors = new Map();
  const byCode = new Map();
  const ids = { member: [], user: [] };
  for (const { account, modelName } of roots) {
    if (account.role === "admin") continue;
    const role = modelName === "Member" ? "member" : "user";
    const key = identity(role, account._id);
    sponsors.set(key, { account, paidDirects: 0 });
    ids[role].push(account._id);
    const code = account.referral_id || account.referralCode;
    if (code) byCode.set(code, key);
  }

  const parents = new Map();
  if (sponsors.size) {
    const filter = { $or: [
      { added_by: { $in: [...byCode.keys()] } },
      { referredBy: { $in: [...ids.member, ...ids.user] }, added_by: { $in: ["", null] } }
    ] };
    // MongoDB transactions require sequential operations on a session.
    for (const [role, Model] of [["member", Member], ["user", User]]) {
      const rows = await Model.find(filter).select("added_by referredBy referredByModel role")
        .session(session || null).lean();
      for (const child of rows) {
        if (child.role === "admin") continue;
        const key = identity(role, child._id);
        const parent = child.added_by ? byCode.get(child.added_by) :
          identity(child.referredByModel === "Member" ? "member" : "user", child.referredBy);
        if (key === parent || !sponsors.has(parent)) continue;
        parents.set(key, parent);
        ids[role].push(child._id);
      }
    }
    const buyers = await CoursePurchase.aggregate([
      { $match: {
        ...activePurchase, ...(at && { paidAt: { $lte: at } }),
        $or: Object.entries(ids).map(([buyerRole, values]) => ({ buyerRole, buyerId: { $in: values } }))
      } },
      { $group: { _id: { role: "$buyerRole", id: "$buyerId" } } }
    ]).session(session || null);
    for (const { _id } of buyers) {
      const key = identity(_id.role, _id.id);
      const parent = sponsors.get(parents.get(key));
      if (parent) parent.paidDirects++;
      if (sponsors.has(key)) sponsors.get(key).hasPurchasedCourse = true;
    }
  }
  return ({ account, modelName }) => {
    const row = sponsors.get(identity(modelName === "Member" ? "member" : "user", account._id));
    if (!row) return undefined;
    const hasPurchasedCourse = Boolean(row.hasPurchasedCourse);
    const paidDirects = row.paidDirects;
    const unlockedLevels = hasPurchasedCourse && account.status !== "inactive"
      ? Math.min(paidDirects, MAX_LEVEL) : 0;
    return { hasPurchasedCourse, paidDirects, unlockedLevels, maxLevels: MAX_LEVEL };
  };
}

module.exports.levelProgress = levelProgress;

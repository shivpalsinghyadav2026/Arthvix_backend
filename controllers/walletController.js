const mongoose = require("mongoose");
const Member = require("../models/member");
const Withdrawal = require("../models/withdrawal");
const { balances } = require("../services/wallet");
const { hasPurchase } = require("../services/membership");
const { encryptBankValue, decryptBankValue } = require("../utils/bankValues");

const pageOf = req => Math.max(1, parseInt(req.query.page, 10) || 1);
const fields = "_id memberId name amountPaise status createdAt dueAt approvedAt closedAt reference reason lastFour";
const { kycBlock } = require("../services/kyc");
const selectBank = "+bankDetails.accountNumberEncrypted +bankDetails.panNumberEncrypted +withdrawalVersion";
const purchaseRequired = "Paid course required";
function fail(message, status = 409) {
  throw Object.assign(new Error(message), { publicStatus: status });
}

function endpoint(handler) {
  return async (req, res) => {
    res.set("Cache-Control", "no-store");
    try {
      const result = await handler(req);
      res.status(handler === request ? 201 : 200).json({ success: true, ...result });
    } catch (err) {
      if (err.publicStatus) return res.status(err.publicStatus).json({ message: err.message });
      if (err.code === 11000) return res.status(409).json({ message: "Transfer reference already recorded." });
      console.error("Wallet operation failed", err.name, err.code);
      res.status(503).json({ message: "Wallet unavailable. Refresh history before retrying." });
    }
  };
}

async function restriction(m, session) {
  if (m.status !== "active") return "Member inactive";
  if (!await hasPurchase(m._id, "member", { session })) return purchaseRequired;
  return kycBlock(m.bankDetails);
}

function destination(m) {
  const { accountHolderName, bankName, ifscCode, accountNumberEncrypted } = m.bankDetails;
  return { accountHolderName, bankName, ifscCode, accountNumber: decryptBankValue(accountNumberEncrypted) };
}

async function history(filter, page, session = null) {
  const rows = await Withdrawal.find(filter).select(fields).sort({ _id: -1 })
    .skip((page - 1) * 20).limit(20).session(session).lean();
  const total = await Withdrawal.countDocuments(filter).session(session);
  return { rows, total, page, totalPages: Math.ceil(total / 20) };
}

// A snapshot keeps the history and displayed balance consistent across a concurrent approval.
const transaction = fn => mongoose.connection.transaction(fn, {
  readConcern: { level: "snapshot" }, writeConcern: { w: "majority" }
});

exports.read = endpoint(req => transaction(async session => {
  const m = await Member.findById(req.user._id).select(selectBank).session(session);
  const blocked = await restriction(m, session);
  if (blocked === purchaseRequired) return { locked: true, blocked };
  return {
    blocked, version: m.withdrawalVersion || 0,
    lastFour: blocked ? null : destination(m).accountNumber.slice(-4),
    wallet: (await balances([m._id], session)).get(String(m._id)),
    ...await history({ member: m._id }, pageOf(req), session)
  };
}));

async function request(req) {
  const { amountPaise, version } = req.body || {};
  if (!Number.isSafeInteger(amountPaise) || amountPaise < 1 || !Number.isSafeInteger(version))
    fail("Enter a positive amount in paise and a wallet version.", 400);
  return transaction(async session => {
    // Serialize requests, reviews and refund debits. A stale mobile retry cannot reserve funds twice.
    const m = await Member.findOneAndUpdate({ _id: req.user._id },
      { $inc: { withdrawalVersion: 1 } }, { session, returnDocument: "after" }).select(selectBank);
    if (!m || m.withdrawalVersion !== version + 1) fail("Wallet changed. Refresh your history.");
    const blocked = await restriction(m, session);
    if (blocked) fail(blocked);
    const wallet = (await balances([m._id], session)).get(String(m._id));
    if (amountPaise > wallet.availablePaise) fail("Insufficient available balance.");
    const bank = destination(m);
    if (bank.accountNumber.slice(-4) !== req.body.lastFour) fail("Bank account changed. Check verified details.");
    const createdAt = new Date();
    const row = new Withdrawal({
      member: m._id, memberId: m.memberId, name: m.name, amountPaise,
      createdAt, dueAt: new Date(createdAt.getTime() + 86400000),
      lastFour: bank.accountNumber.slice(-4), destination: encryptBankValue(JSON.stringify(bank))
    });
    await row.save({ session });
    return { id: row._id, dueAt: row.dueAt };
  });
}
exports.request = endpoint(request);

exports.list = endpoint(async req => {
  const filter = {};
  const { status, memberId } = req.query;
  if (status === "open") filter.status = { $in: ["pending", "approved"] };
  else if (status && status !== "all") filter.status = String(status);
  if (memberId) filter.memberId = String(memberId).trim().toUpperCase();
  const totals = await Withdrawal.aggregate([
    { $group: { _id: "$status", count: { $sum: 1 }, amountPaise: { $sum: "$amountPaise" } } }
  ]);
  return { totals: Object.fromEntries(totals.map(row => [row._id, row])), ...await history(filter, pageOf(req)) };
});

async function getRow(req, session = null) {
  if (!mongoose.isObjectIdOrHexString(req.params.id)) fail("Invalid request ID", 400);
  const row = await Withdrawal.findById(req.params.id).select("+destination").session(session);
  if (!row) fail("Request not found", 404);
  return row;
}

function canTransfer(row, admin) {
  return row.status === "approved" && row.approvedBy.equals(admin);
}

exports.bank = endpoint(async req => {
  const row = await getRow(req);
  if (!canTransfer(row, req.user._id)) fail("Only the approving admin can view transfer details.", 403);
  return { bank: JSON.parse(decryptBankValue(row.destination)) };
});

exports.review = endpoint(req => transaction(async session => {
  const row = await getRow(req, session);
  const { action, reference, reason } = req.body || {};
  const admin = req.user._id;
  if (row.status !== "pending" && !canTransfer(row, admin)) fail("Request already processed or assigned to another admin.");
  const m = await Member.findByIdAndUpdate(row.member, { $inc: { walletRevision: 1 } }, { session }).select(selectBank);
  if (action === "approve" && row.status === "pending") {
    const blocked = await restriction(m, session);
    if (blocked) fail(blocked);
    if (decryptBankValue(row.destination) !== JSON.stringify(destination(m)))
      fail("Bank details changed. Reject and ask for a new request.");
    const wallet = (await balances([m._id], session)).get(String(m._id));
    if (wallet.balancePaise < 0) fail("Refund reduced funds. Reject unfunded requests before approval.");
    row.status = "approved";
    row.approvedBy = admin;
    row.approvedAt = new Date();
  } else if (action === "pay" && canTransfer(row, admin)) {
    if (typeof reference !== "string" || !/^[A-Za-z0-9-]{4,64}$/.test(reference.trim()))
      fail("Enter a valid bank reference (4–64 letters, digits or hyphens).", 400);
    row.reference = reference.trim().toUpperCase();
    row.status = "paid";
  } else if (action === "reject") {
    if (typeof reason !== "string" || !reason.trim() || reason.length > 300) fail("Give a reason (up to 300 characters).", 400);
    row.reason = reason.trim();
    row.status = "rejected";
  } else fail("Invalid status transition.");
  if (row.status !== "approved") {
    row.closedAt = new Date();
    row.closedBy = admin;
  }
  await row.save({ session });
  return { status: row.status };
}));

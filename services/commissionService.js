const { levelProgress } = require("./membership");
const mongoose = require("mongoose");
const Member = require("../models/member");
const User = require("../models/user");
const CoursePurchase = require("../models/coursePurchase");
const CommissionTransaction = require("../models/courseCommissionTransaction");
const CourseRefund = require("../models/courseRefund");

const { LEVEL_RATES, MAX_LEVEL, calculateLevelCommissions } = require("./levelPlan");

const applySession = (query, session) => session ? query.session(session) : query;

const isTransactionalTopology = () => {
  const type = mongoose.connection.client?.topology?.description?.type || "";
  return /ReplicaSet|Sharded|LoadBalanced/.test(type);
};

async function withOptionalTransaction(work) {
  if (!isTransactionalTopology()) return work(null);
  const session = await mongoose.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

function accountRole(account, modelName) {
  return modelName === "Member" ? "member" : account.role || "user";
}

function getAccountReferralId(account) {
  return account?.referral_id || account?.referralCode || "";
}

async function findAccountByReferralId(code, session) {
  if (!code) return null;
  let memberQuery = Member.findOne({ $or: [{ referral_id: code }, { referralCode: code }] });
  let member = await applySession(memberQuery, session);
  if (member) return { account: member, modelName: "Member" };

  let userQuery = User.findOne({ $or: [{ referral_id: code }, { referralCode: code }] });
  const user = await applySession(userQuery, session);
  return user ? { account: user, modelName: "user" } : null;
}

async function findLegacySponsor(account, modelName, session) {
  if (!account?.referredBy) return null;
  const sponsorModel = account.referredByModel || "user";
  const Model = sponsorModel === "Member" ? Member : User;
  const sponsor = await applySession(Model.findById(account.referredBy), session);
  return sponsor ? { account: sponsor, modelName: sponsorModel } : null;
}

async function resolveSponsorChain(purchaser, purchaserModelName, session, limit = MAX_LEVEL) {
  const chain = [];
  const visited = new Set([`${purchaserModelName}:${String(purchaser._id)}`]);
  let current = purchaser;
  let currentModel = purchaserModelName;

  for (let generation = 1; generation <= Math.min(MAX_LEVEL, limit); generation += 1) {
    let sponsor = current.added_by
      ? await findAccountByReferralId(current.added_by, session)
      : await findLegacySponsor(current, currentModel, session);
    if (!sponsor) break;

    const identity = `${sponsor.modelName}:${String(sponsor.account._id)}`;
    if (visited.has(identity)) break;
    visited.add(identity);

    chain.push({
      generation,
      account: sponsor.account,
      modelName: sponsor.modelName,
      role: accountRole(sponsor.account, sponsor.modelName),
      referralId: getAccountReferralId(sponsor.account)
    });
    current = sponsor.account;
    currentModel = sponsor.modelName;
  }
  return chain;
}

function calculateRefundCommissionReversal(commissionAmount, purchaseAmount, refundedAmountBefore, thisRefundAmount) {
  if (purchaseAmount <= 0 || thisRefundAmount <= 0) return 0;
  const cumulativeRefund = Math.min(purchaseAmount, refundedAmountBefore + thisRefundAmount);
  const targetReversal = Math.round(commissionAmount * cumulativeRefund / purchaseAmount);
  const alreadyReversed = Math.round(commissionAmount * Math.min(purchaseAmount, refundedAmountBefore) / purchaseAmount);
  return Math.max(0, targetReversal - alreadyReversed);
}

async function creditPurchaseCommissions(purchase, session) {
  if (purchase.commissionsProcessedAt) return { credited: 0, generations: [] };
  if (purchase.status !== "paid") return { credited: 0, generations: [] };

  const Buyer = purchase.buyerRole === "member" ? Member : User;
  const member = await applySession(Buyer.findById(purchase.buyerId), session);
  if (!member) return { credited: 0, generations: [] };

  const chain = await resolveSponsorChain(member, Buyer.modelName, session);
  const progress = await levelProgress(chain, { session, at: purchase.paidAt });
  const { rates } = await require("./rates").currentRates(session);
  const calculations = calculateLevelCommissions(Number(purchase.amount), chain, rates);
  let credited = 0;
  const generations = [];

  for (const item of calculations) {
    if (item.commissionAmount <= 0 || !item.sponsor.referralId) continue;
    // The just-confirmed purchase counts for its direct sponsor in this session.
    // A locked position never moves another sponsor up the chain.
    if (item.sponsor.role !== "admin" &&
        progress(item.sponsor).unlockedLevels < item.generation) continue;
    generations.push({ generation: item.generation, percentage: item.percentage, commissionAmount: item.commissionAmount });
    const isMemberReceiver = item.sponsor.modelName === "Member";
    const isUserReceiver = item.sponsor.modelName === "user";
    const entry = {
      idempotencyKey: `purchase:${purchase._id}:generation:${item.generation}:commission`,
      coursePurchaseId: purchase._id,
      courseId: purchase.course,
      purchasingMemberId: member._id,
      receiverMemberId: isMemberReceiver ? item.sponsor.account._id : null,
      receiverUserId: isUserReceiver ? item.sponsor.account._id : null,
      receiverRole: item.sponsor.role,
      receiverReferralId: item.sponsor.referralId,
      generation: item.generation,
      commissionPercentage: item.percentage,
      eligiblePurchaseAmount: Number(purchase.amount),
      commissionAmount: item.commissionAmount,
      transactionType: "commission",
      status: "credited",
      currency: purchase.currency || "INR",
      transactionDate: purchase.paidAt || new Date()
    };

    try {
      const result = await CommissionTransaction.updateOne(
        { idempotencyKey: entry.idempotencyKey },
        { $setOnInsert: entry },
        { upsert: true, ...(session ? { session } : {}) }
      );
      if (result.upsertedCount) credited += 1;
    } catch (error) {
      if (error.code !== 11000 || session) throw error;
    }
  }
  purchase.commissionsProcessedAt = new Date();
  await purchase.save(session ? { session } : undefined);
  return { credited, generations };
}

async function confirmPaidPurchase(purchaseId, payment) {
  return withOptionalTransaction(async (session) => {
    const purchase = await applySession(CoursePurchase.findById(purchaseId), session);
    if (!purchase) throw new Error("Course purchase not found");
    if (["refunded", "partially_refunded"].includes(purchase.status)) {
      return { purchase, commission: { credited: 0, generations: [] } };
    }
    if (purchase.status === "paid" && purchase.commissionsProcessedAt) {
      return { purchase, commission: { credited: 0, generations: [] } };
    }
    purchase.status = "paid";
    purchase.razorpayPaymentId = payment.id;
    purchase.paidAt = purchase.paidAt || new Date();
    await purchase.save(session ? { session } : undefined);
    const commission = await creditPurchaseCommissions(purchase, session);
    return { purchase, commission };
  });
}

async function markPaymentFailed(orderId, paymentId) {
  return CoursePurchase.findOneAndUpdate(
    { razorpayOrderId: orderId, status: { $in: ["pending", "failed"] } },
    { $set: { status: "failed", razorpayPaymentId: paymentId || "" } },
    { new: true }
  );
}

async function reversePurchaseCommissions(purchase, refund, session) {

  const credits = await applySession(
    CommissionTransaction.find({ coursePurchaseId: purchase._id, transactionType: "commission" }),
    session
  );
  let reversedCount = 0;
  const refundedBefore = Number(purchase.refundedAmount || 0);

  for (const credit of credits) {
    const targetReversal = Math.round(credit.commissionAmount * Math.min(Number(purchase.amount), refundedBefore + Number(refund.amount)) / Number(purchase.amount));
    const previousReversals = await applySession(
      CommissionTransaction.aggregate([
        { $match: { coursePurchaseId: purchase._id, generation: credit.generation, transactionType: "refund_reversal" } },
        { $group: { _id: null, total: { $sum: "$commissionAmount" } } }
      ]),
      session
    );
    const alreadyReversed = previousReversals[0]?.total || 0;
    const reversalAmount = Math.max(0, targetReversal - alreadyReversed);
    if (!reversalAmount) continue;
    // Serialize debits with withdrawals on the same member document.
    if (session && credit.receiverMemberId) {
      await Member.updateOne({ _id: credit.receiverMemberId }, { $inc: { walletRevision: 1 } }, { session });
    }

    const entry = {
      idempotencyKey: `refund:${refund.razorpayRefundId}:purchase:${purchase._id}:generation:${credit.generation}`,
      coursePurchaseId: purchase._id,
      courseId: purchase.course,
      purchasingMemberId: purchase.buyerId,
      receiverMemberId: credit.receiverMemberId,
      receiverUserId: credit.receiverUserId,
      receiverRole: credit.receiverRole,
      receiverReferralId: credit.receiverReferralId,
      generation: credit.generation,
      commissionPercentage: credit.commissionPercentage,
      eligiblePurchaseAmount: Number(refund.amount),
      commissionAmount: reversalAmount,
      transactionType: "refund_reversal",
      razorpayRefundId: refund.razorpayRefundId,
      status: "reversed",
      currency: purchase.currency || "INR",
      transactionDate: refund.processedAt || new Date()
    };
    try {
      const result = await CommissionTransaction.updateOne(
        { idempotencyKey: entry.idempotencyKey },
        { $setOnInsert: entry },
        { upsert: true, ...(session ? { session } : {}) }
      );
      if (result.upsertedCount) reversedCount += 1;
    } catch (error) {
      if (error.code !== 11000 || session) throw error;
    }
  }
  return reversedCount;
}

async function processRefund(refundPayload) {
  return withOptionalTransaction(async (session) => {
    let refund = await applySession(CourseRefund.findOne({ razorpayRefundId: refundPayload.id }), session);
    let purchase = refund
      ? await applySession(CoursePurchase.findById(refund.coursePurchaseId), session)
      : await applySession(CoursePurchase.findOne({ razorpayPaymentId: refundPayload.payment_id }), session);
    if (!purchase) throw new Error("Course purchase for refund was not found");

    if (!refund) {
      refund = new CourseRefund({
        coursePurchaseId: purchase._id,
        razorpayRefundId: refundPayload.id,
        razorpayPaymentId: refundPayload.payment_id,
        amount: Number(refundPayload.amount),
        currency: refundPayload.currency || purchase.currency || "INR",
        status: "pending"
      });
    }
    if (refund.status === "processed") return { purchase, refund, duplicate: true };

    refund.status = "processed";
    refund.processedAt = new Date();
    await refund.save(session ? { session } : undefined);

    const reversalCount = await reversePurchaseCommissions(purchase, refund, session);
    purchase.refundedAmount = Math.min(Number(purchase.amount), Number(purchase.refundedAmount || 0) + Number(refund.amount));
    purchase.processedRefundIds = [...new Set([...(purchase.processedRefundIds || []), refund.razorpayRefundId])];
    purchase.status = purchase.refundedAmount >= purchase.amount ? "refunded" : "partially_refunded";
    if (session && purchase.buyerRole === "member" && purchase.status === "refunded") {
      // A final course refund and a withdrawal must not commit against stale eligibility.
      await Member.updateOne({ _id: purchase.buyerId }, { $inc: { walletRevision: 1 } }, { session });
    }
    await purchase.save(session ? { session } : undefined);
    return { purchase, refund, reversalCount, duplicate: false };
  });
}

async function failRefund(refundPayload) {
  const purchase = await CoursePurchase.findOne({ razorpayPaymentId: refundPayload.payment_id });
  if (!purchase) return null;
  return CourseRefund.findOneAndUpdate(
    { razorpayRefundId: refundPayload.id },
    {
      $setOnInsert: {
        coursePurchaseId: purchase._id,
        razorpayRefundId: refundPayload.id,
        razorpayPaymentId: refundPayload.payment_id,
        amount: Number(refundPayload.amount || 0),
        currency: refundPayload.currency || purchase.currency || "INR"
      },
      $set: { status: "failed" }
    },
    { upsert: true, new: true }
  );
}

module.exports = {
  GENERATION_RATES: LEVEL_RATES,
  calculateGenerationCommissions: calculateLevelCommissions,
  calculateRefundCommissionReversal,
  resolveSponsorChain,
  creditPurchaseCommissions,
  confirmPaidPurchase,
  markPaymentFailed,
  processRefund,
  failRefund,
  withOptionalTransaction
};

// MONGOD_BIN must point to a local mongod executable. Uses a fresh temporary replica set.
const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const start = require("../testSupport/localDatabase");
const Member = require("../models/member");
const User = require("../models/user");
const Purchase = require("../models/coursePurchase");
const Ledger = require("../models/courseCommissionTransaction");
const unify = require("../scripts/unifyMembers");
const { confirmPaidPurchase, processRefund } = require("../services/commissionService");

test("registration, six levels, paid access, reversals, payout checks and legacy migration", {
  skip: !process.env.MONGOD_BIN, timeout: 60000
}, async t => {
  const call = await start(t);
  const password = "testing-123";
  const profile = i => ({ name: "Test " + i, phone: String(9000000000 + i), email: i + "@example.test", password, state: "Delhi" });
  await User.create({ ...profile(0), role: "admin" });
  const admin = (await call("/admin/login", profile(0), null, 200)).token;
  const a = (await call("/members", profile(1), admin)).member;
  assert.match(a.memberId, /^ARB\d{6}$/);
  const app = await call("/auth/register", { ...profile(2), referralCode: a.referralCode });
  assert.equal(app.user.role, "member");
  assert.ok(app.user.memberId);
  assert.equal(await Member.countDocuments({ package: null }), 2);
  await call("/auth/register", { ...profile(3), email: a.email }, null, 409);
  await call("/members", { ...profile(3), phone: app.user.phone }, admin, 409);
  const token = (await call("/auth/login", { email: a.email, password }, null, 200)).token;
  const phone = await call("/members/login", { phone: app.user.phone, password }, null, 200);
  assert.equal(phone.member.memberId, app.user.memberId);
  const report = (section, bearer = token) => call("/genealogy/me/" + section, undefined, bearer);
  for (const section of ["tree", "generations", "generations/1", "direct", "income", "transactions"]) {
    assert.equal((await report(section)).locked, true);
  }
  const buy = async (buyerId, order, buyerRole = "member") => Purchase.create({
    buyerId, buyerRole, course: new mongoose.Types.ObjectId(), amount: 10000, razorpayOrderId: order
  });
  const first = await buy(a.id, "a");
  assert.equal((await report("income")).locked, true);
  await confirmPaidPurchase(first._id, { id: "p1" });
  assert.equal((await report("direct")).data[0].memberId, app.user.memberId);
  assert.equal((await report("income")).payoutStatus, "KYC approval required");
  assert.equal((await report("income")).levelPlan.unlockedLevels, 0);
  const second = await buy(app.user.id, "b");
  await confirmPaidPurchase(second._id, { id: "p2" });
  await confirmPaidPurchase(second._id, { id: "p2" });
  assert.equal((await report("income")).totalGenerationIncomePaise, 1000);
  assert.equal((await report("transactions")).data[0].commissionAmountPaise, 1000);
  await Member.updateOne({ _id: a.id }, { "bankDetails.kycStatus": "approved" });
  assert.equal((await report("income")).payoutStatus, "Complete KYC details required");
  const payouts = await call("/genealogy/admin/payouts", undefined, admin);
  assert.equal(payouts.data.find(row => row.memberId === a.memberId).netAmountPaise, 1000);
  await call("/genealogy/admin/payouts", undefined, token, 403);
  await processRefund({ id: "r1", payment_id: "p2", amount: 2500 });
  assert.equal((await report("income")).totalGenerationIncomePaise, 750);
  assert.equal((await report("direct", app.token)).total, 0);
  assert.equal((await report("income")).levelPlan.unlockedLevels, 1);
  await processRefund({ id: "r2", payment_id: "p2", amount: 7500 });
  assert.equal((await report("income")).totalGenerationIncomePaise, 0);
  assert.equal((await report("direct", app.token)).locked, true);
  assert.equal((await report("income")).levelPlan.unlockedLevels, 0);
  const listed = await call("/genealogy/admin/members?type=member", undefined, admin);
  assert.equal(listed.total, 2);
  assert.equal(listed.data.find(m => m.memberId === a.memberId).hasPurchasedCourse, true);
  assert.equal(listed.data.find(m => m.memberId === app.user.memberId).hasPurchasedCourse, false);
  assert.equal((await call("/genealogy/admin/overview", undefined, admin)).overview.totalKyc, 1);
  let parent = app.user;
  const chain = [a, parent];
  for (let i = 3; i <= 8; i++) {
    parent = (await call("/auth/register", { ...profile(i), referralCode: parent.referralCode })).user;
    chain.push(parent);
  }
  assert.equal((await report("generations")).generations.length, 6);
  await call("/genealogy/me/generations/7", undefined, token, 400);
  let node = (await call("/genealogy/admin/tree", undefined, admin)).tree[0];
  while (node.children.length) node = node.children[0];
  assert.equal(node.generation, 6);
  const third = await buy(parent.id, "c");
  await confirmPaidPurchase(third._id, { id: "p3" });
  assert.equal(await Ledger.countDocuments({ coursePurchaseId: third._id }), 0);
  const middle = await buy(chain[2].id, "middle");
  await confirmPaidPurchase(middle._id, { id: "p4" });
  // A purchase two levels down cannot unlock income for the grandparent.
  assert.equal((await report("income")).totalGenerationIncomePaise, 0);
  for (let i = 1; i <= 5; i++) {
    if (i === 2) continue;
    const p = await buy(chain[i].id, "chain" + i);
    await confirmPaidPurchase(p._id, { id: "chain-paid" + i });
  }
  await confirmPaidPurchase(middle._id, { id: "p4" });
  assert.equal(await Ledger.countDocuments({ coursePurchaseId: middle._id, generation: 1 }), 0);
  const repeat = await buy(app.user.id, "repeat");
  await confirmPaidPurchase(repeat._id, { id: "repeat" });
  assert.equal((await report("direct")).levelPlan.paidDirects, 1);
  const before = await buy(chain[2].id, "before");
  await confirmPaidPurchase(before._id, { id: "before" });
  assert.equal(await Ledger.countDocuments({ coursePurchaseId: before._id, generation: 2 }), 0);
  // Give each sponsor enough distinct direct buyers for their actual distance.
  let index = 100;
  for (let i = 0; i < 5; i++) {
    for (let n = 1; n < 6 - i; n++) {
      const row = (await call("/members", { ...profile(++index), referralCode: chain[i].referralCode }, admin)).member;
      const order = await buy(row.id, "extra-" + index);
      await confirmPaidPurchase(order._id, { id: "extra-" + index });
      if (i === 0) assert.equal((await report("generations")).levelPlan.unlockedLevels, n + 1);
    }
  }
  await confirmPaidPurchase(before._id, { id: "before" });
  assert.equal(await Ledger.countDocuments({ coursePurchaseId: before._id, generation: 2 }), 0);
  const last = await buy(chain[6].id, "last");
  await confirmPaidPurchase(last._id, { id: "p5" });
  const credits = await Ledger.find({ coursePurchaseId: last._id }).sort({ generation: 1 });
  assert.deepEqual(credits.map(row => row.commissionAmount), [1000, 400, 250, 150, 120, 80]);
  const seventh = (await call("/members", { ...profile(200), referralCode: a.referralCode }, admin)).member;
  const extra = await buy(seventh.id, "seventh");
  await confirmPaidPurchase(extra._id, { id: "seventh" });
  assert.deepEqual((await report("income")).levelPlan,
    { hasPurchasedCourse: true, paidDirects: 7, unlockedLevels: 6, maxLevels: 6 });
  await processRefund({ id: "r3", payment_id: "seventh", amount: 10000 });
  await processRefund({ id: "r4", payment_id: "extra-101", amount: 10000 });
  assert.equal((await report("income")).levelPlan.unlockedLevels, 5);
  const after = await buy(chain[6].id, "after");
  await confirmPaidPurchase(after._id, { id: "after" });
  assert.equal(await Ledger.countDocuments({ coursePurchaseId: after._id, generation: 6 }), 0);
  assert.equal(await Ledger.countDocuments({ coursePurchaseId: last._id, generation: 6 }), 1);
  const old = await User.create({ ...profile(9), referralCode: "REF123TEST" });
  const original = await buy(old._id, "legacy", "user");
  await Purchase.updateOne({ _id: original._id }, { status: "paid", paidAt: new Date() });
  const child = (await call("/members", { ...profile(10), referralCode: old.referralCode }, admin)).member;
  assert.equal((await unify()).legacyUsers, 1);
  assert.equal(await Member.findById(old._id), null);
  assert.deepEqual((await unify(true)).issues, []);
  const session = await call("/auth/login", { email: old.email, password }, null, 200);
  assert.equal(session.member._id, String(old._id));
  assert.equal((await report("direct", session.token)).data[0].memberId, child.memberId);
  assert.equal((await Purchase.findById(original._id)).buyerRole, "member");
  assert.equal((await unify(true)).legacyUsers, 0);
  assert.equal(await User.countDocuments({ role: "admin" }), 1);
  const conflict = await User.create({ ...profile(11), email: a.email });
  assert.ok((await unify(true)).issues.length);
  assert.ok(await User.exists({ _id: conflict._id }));
});

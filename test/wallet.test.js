const test = require("node:test");
const assert = require("node:assert/strict");
const mongoose = require("mongoose");
const start = require("../testSupport/localDatabase");
const Member = require("../models/member");
const User = require("../models/user");
const Purchase = require("../models/coursePurchase");
const { encryptBankValue } = require("../utils/bankValues");
const { confirmPaidPurchase, processRefund } = require("../services/commissionService");

test("rate revisions, concurrent holds, private history, manual payments and refunds", {
  skip: !process.env.MONGOD_BIN, timeout: 60000
}, async t => {
  process.env.BANK_ENCRYPTION_KEY = "aa".repeat(32);
  const call = await start(t);
  const profile = i => ({ name: "Test " + i, phone: String(9000000000 + i), email: i + "@example.test", password: "testing-123", state: "Delhi" });
  await User.create({ ...profile(0), role: "admin" });
  const admin = (await call("/admin/login", profile(0), null, 200)).token;
  const a = await call("/auth/register", profile(1));
  const b = await call("/auth/register", { ...profile(2), referralCode: a.user.referralCode });
  async function buy(buyerId, id) {
    const p = await Purchase.create({ buyerId, buyerRole: "member", course: new mongoose.Types.ObjectId(), amount: 10000, razorpayOrderId: id });
    await confirmPaidPurchase(p._id, { id });
  }
  const me = "/genealogy/me/";
  const base = "/genealogy/admin/";
  const wallet = () => call(me + "wallet", undefined, a.token);
  const request = (amountPaise, version, status) => call(me + "withdrawals", { amountPaise, version, lastFour: "7890" }, a.token, status);
  const review = (id, action, data, status = 200) => call(base + "withdrawals/" + id, { action, ...data }, admin, status);
  assert.equal((await wallet()).locked,true);
  assert.equal((await request(100,0,409)).message,"Paid course required");
  await buy(a.user.id, "a");
  await buy(b.user.id, "b");
  const rates = [12.25,4,2,1,1,0];
  const change = (token, status, values = rates) => call(base + "rates", { rates: values, version: 0 }, token, status, "PUT");
  await change(a.token, 403);
  await change(admin, 400, [100,1,1,1,1,1]);
  await change(admin, 200);
  await change(admin, 409);
  assert.equal((await call(base+"income", undefined, admin)).generations[0].percentage, 12.25);
  await buy(b.user.id, "c");
  assert.equal((await wallet()).wallet.availablePaise, 2225);
  await request(100, 0, 409);
  await Member.updateOne({ _id: a.user.id }, { bankDetails: {
    kycStatus: "approved", accountHolderName: "Tester", bankName: "Test Bank",
    ifscCode: "TEST0000001", accountNumberEncrypted: encryptBankValue("1234567890")
  } });
  assert.equal((await request(100,0,409)).message,"Complete KYC details required");
  const submit = () => call("/members/bank-details", {
    kycContactNumber: "9000000001", accountType: "savings", bankName: "Test Bank",
    accountHolderName: "Tester", ifscCode: "TEST0000001", accountNumber: "1234567890",
    confirmAccountNumber: "1234567890", panNumber: "ABCDE1234F"
  }, a.token, 200, "PUT");
  const kyc = status => call("/admin/members/"+a.user.id+"/kyc/review", {status}, admin, 200,"PUT");
  await submit();
  assert.equal((await request(100,0,409)).message,"KYC approval pending");
  await kyc("rejected");
  assert.match((await request(100,0,409)).message,/rejected/);
  await submit();
  await kyc("approved");
  assert.equal((await wallet()).blocked,null);
  assert.equal((await call(me+"income",undefined,a.token)).payoutStatus,"Eligible for review");
  await request(-1, 0, 400);
  await request(2226, 0, 409);
  const results = await Promise.allSettled([request(500,0), request(500,0)]);
  assert.equal(results.filter(r => r.status === "fulfilled").length, 1, JSON.stringify(results));
  const conflict = results.find(r => r.status === "rejected");
  assert.equal(conflict.reason.actual, 409);
  await request(500,0,409);
  const state = await wallet();
  assert.equal(state.wallet.availablePaise,1725);
  assert.equal(state.rows.length,1);
  const row = state.rows[0];
  assert.equal(new Date(row.dueAt)-new Date(row.createdAt),86400000);
  assert.equal(row.destination,undefined);
  assert.equal((await call(me+"wallet",undefined,b.token)).rows.length,0);
  await call(base+"withdrawals",undefined,b.token,403);
  const bank = base+"withdrawals/"+row._id+"/bank";
  await call(bank,undefined,admin,403);
  await review(row._id,"pay",{reference:"TEST123"},409);
  await review(row._id,"approve");
  assert.equal((await call(bank,undefined,admin)).bank.accountNumber,"1234567890");
  assert.equal((await wallet()).wallet.approvedPaise,500);
  await review(row._id,"pay",{reference:"TEST123"});
  await review(row._id,"reject",{reason:"no"},409);
  const next = await request(500,1);
  await review(next.id,"approve");
  await review(next.id,"pay",{reference:"test123"},409);
  await review(next.id,"reject",{reason:"Transfer failed"});
  assert.equal((await wallet()).wallet.availablePaise,1725);
  const last = await request(1500,2);
  await processRefund({ id:"refund", payment_id:"b", amount:10000 });
  await review(last.id,"approve",{},409);
  await review(last.id,"reject",{reason:"Refund"});
  assert.equal((await wallet()).wallet.availablePaise,725);
  assert.equal((await call(base+"withdrawals",undefined,admin)).totals.paid.amountPaise,500);
  const report = await call(base+"payouts",undefined,admin);
  assert.equal(report.data.find(r => r.memberId === a.user.memberId).availablePaise,725);
  const changed = await request(725,3);
  assert.equal((await wallet()).wallet.availablePaise,0);
  await Member.updateOne({ _id: a.user.id }, { "bankDetails.ifscCode": "TEST0000002" });
  await review(changed.id,"approve",{},409);
  await review(changed.id,"reject",{reason:"Bank changed"});
  assert.equal((await wallet()).wallet.availablePaise,725);
  const held = await request(100,4);
  await submit();
  assert.equal((await review(held.id,"approve",{},409)).message,"KYC approval pending");
  await kyc("approved");
  await processRefund({ id:"own", payment_id:"a", amount:10000 });
  assert.equal((await wallet()).locked,true);
  assert.equal((await request(100,5,409)).message,"Paid course required");
  assert.equal((await review(held.id,"approve",{},409)).message,"Paid course required");
  await review(held.id,"reject",{reason:"Course refunded"});
  await buy(a.user.id,"again");
  await processRefund({ id:"refund2", payment_id:"c", amount:10000 });
  assert.equal((await wallet()).wallet.balancePaise,-500);
  assert.equal((await wallet()).wallet.availablePaise,0);
  await request(1,5,409);
});

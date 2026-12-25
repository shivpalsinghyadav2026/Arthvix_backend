const { decryptBankValue } = require("../utils/bankValues");

function completeKyc(bank) {
  if (!bank?.bankName?.trim() || !bank.accountHolderName?.trim() ||
      !["savings", "current"].includes(bank.accountType) ||
      !/^\d{10}$/.test(bank.kycContactNumber) ||
      !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(bank.ifscCode)) return false;
  try {
    return /^\d{9,18}$/.test(decryptBankValue(bank.accountNumberEncrypted)) &&
      /^[A-Z]{5}\d{4}[A-Z]$/.test(decryptBankValue(bank.panNumberEncrypted));
  } catch {
    return false;
  }
}

function kycBlock(bank) {
  if (bank?.kycStatus === "pending") return "KYC approval pending";
  if (bank?.kycStatus === "rejected") return "KYC rejected. Update and resubmit your details.";
  if (bank?.kycStatus !== "approved") return "KYC approval required";
  return completeKyc(bank) ? null : "Complete KYC details required";
}

module.exports = { completeKyc, kycBlock };

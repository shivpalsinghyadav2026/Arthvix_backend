const { currentRates } = require("../services/rates");
const { balances } = require("../services/wallet");
const { MAX_LEVEL } = require("../services/levelPlan");
const Member = require("../models/member");
const Purchase = require("../models/coursePurchase");
const { activePurchase, payoutStatus, levelProgress } = require("../services/membership");

const CommissionTransaction = require("../models/courseCommissionTransaction");

const {
  getAccountByIdentity,
  getMemberRoot,
  getDescendants,
  summarizeGenerations,
  buildTree,
  makeAccountView,
  getAllAccounts,
  buildGlobalForest
} = require("../services/genealogyService");

const resolveRoot = async (req, memberId) => {
  if (memberId) {
    if (req.user.role !== "admin") return null;
    return getMemberRoot(memberId);
  }

  return getAccountByIdentity(req.user._id, req.user.role);
};

const accountQuery = (root) =>
  root.modelName === "Member"
    ? {
        receiverMemberId: root.account._id,
        receiverRole: "member"
      }
    : {
        receiverUserId: root.account._id,
        receiverRole: root.account.role || "user"
      };

const rupees = (paise) =>
  Math.round(Number(paise || 0)) / 100;

function calculateIncome(transactions, { rates, version }) {
  const byGeneration = new Map(
    Array.from({ length: MAX_LEVEL }, (_, index) => [
      index + 1,
      {
        generation: index + 1,
        creditedAmount: 0,
        reversedAmount: 0,
        netAmount: 0
      }
    ])
  );

  for (const transaction of transactions) {
    const line = byGeneration.get(transaction.generation);
    if (!line) continue;

    if (transaction.transactionType === "refund_reversal") {
      line.reversedAmount += transaction.commissionAmount;
    } else {
      line.creditedAmount += transaction.commissionAmount;
    }
  }

  const generations = [...byGeneration.values()].map((line) => {
    line.netAmount =
      line.creditedAmount - line.reversedAmount;

    return {
      generation: line.generation,
      level: line.generation,
      percentage: rates[line.generation - 1],
      creditedAmountPaise: line.creditedAmount,
      reversedAmountPaise: line.reversedAmount,
      netAmountPaise: line.netAmount,
      creditedAmount: rupees(line.creditedAmount),
      reversedAmount: rupees(line.reversedAmount),
      netAmount: rupees(line.netAmount)
    };
  });

  const totalPaise = generations.reduce(
    (total, line) => total + line.netAmountPaise,
    0
  );

  return {
    rateVersion: version,
    currency: "INR",
    generations,
    totalGenerationIncomePaise: totalPaise,
    totalGenerationIncome: rupees(totalPaise)
  };
}

async function getRootData(req, res, memberId) {
  const root = await resolveRoot(req, memberId);

  if (!root) {
    return res.status(
      memberId && req.user.role !== "admin" ? 403 : 404
    ).json({
      success: false,
      message: "Genealogy account not found or access denied"
    });
  }

  return root;
}

// ========================================
// EXISTING MEMBER / USER APIs
// ========================================

exports.getTree = async (req, res) => {
  try {
    const root = await getRootData(
      req,
      res,
      req.params.memberId
    );

    if (!root || root.statusCode) return root;

    const { descendants } = await getDescendants(root);
    const generations = summarizeGenerations(descendants);

    return res.status(200).json({
      success: true,
      root: makeAccountView(root.account, root.modelName, 0),
      totalGenealogyMembers: descendants.filter(
        (node) => node.modelName === "Member"
      ).length,
      totalGenealogyAccounts: descendants.length,
      generationCounts: generations,
      tree: buildTree(root, descendants)
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

exports.getDirectReferrals = async (req, res) => {
  try {
    const root = await getRootData(
      req,
      res,
      req.params.memberId
    );

    if (!root || root.statusCode) return root;

    const { descendants } = await getDescendants(root, 1);

    const progress = await levelProgress([root]);
    return res.status(200).json({
      levelPlan: progress(root),
      success: true,
      total: descendants.length,
      data: descendants.map((node) =>
        makeAccountView(
          node.account,
          node.modelName,
          node.generation
        )
      )
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

exports.getGenerationCounts = async (req, res) => {
  try {
    const root = await getRootData(
      req,
      res,
      req.params.memberId
    );

    if (!root || root.statusCode) return root;

    const { descendants } = await getDescendants(root);
    const generations = summarizeGenerations(descendants);

    const progress = await levelProgress([root]);
    return res.status(200).json({
      levelPlan: progress(root),
      success: true,
      totalGenealogyMembers: descendants.filter(
        (node) => node.modelName === "Member"
      ).length,
      totalGenealogyAccounts: descendants.length,
      generations
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

exports.getGenerationMembers = async (req, res) => {
  try {
    const generation = Number(req.params.generation);

    if (!Number.isInteger(generation) || generation < 1 || generation > MAX_LEVEL) {
      return res.status(400).json({
        success: false,
        message: "Generation must be an integer from 1 to 6"
      });
    }

    const root = await getRootData(
      req,
      res,
      req.params.memberId
    );

    if (!root || root.statusCode) return root;

    const { descendants } = await getDescendants(
      root,
      generation
    );

    const data = descendants
      .filter((node) => node.generation === generation)
      .map((node) =>
        makeAccountView(
          node.account,
          node.modelName,
          node.generation
        )
      );

    return res.status(200).json({
      success: true,
      generation,
      total: data.length,
      data
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

exports.getIncome = async (req, res) => {
  try {
    const root = await getRootData(
      req,
      res,
      req.params.memberId
    );

    if (!root || root.statusCode) return root;

    const transactions = await CommissionTransaction
      .find(accountQuery(root))
      .lean();

    const income = calculateIncome(transactions, await currentRates());
    const progress = await levelProgress([root]);
    const profile = req.user.role === "member" ? await Member.findById(req.user._id).select("bankDetails").lean() : null;
    const wallet = req.user.role === "member" ? (await balances([req.user._id])).get(String(req.user._id)) : null;
    return res.status(200).json({
      levelPlan: progress(root),
      success: true,
      ...income,
      payoutStatus: req.user.role === "admin" ? undefined :
        payoutStatus(true, profile?.bankDetails, wallet?.availablePaise ?? income.totalGenerationIncomePaise)
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

exports.getCommissionHistory = async (req, res) => {
  try {
    const root = await getRootData(
      req,
      res,
      req.params.memberId
    );

    if (!root || root.statusCode) return root;

    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number(req.query.limit) || 25)
    );

    const filter = accountQuery(root);

    const [total, transactions] = await Promise.all([
      CommissionTransaction.countDocuments(filter),
      CommissionTransaction.find(filter)
        .sort({ transactionDate: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
    ]);

    return res.status(200).json({
      success: true,
      total,
      page,
      limit,
      data: transactions.map(row => ({
        ...row, commissionAmountPaise: row.commissionAmount, createdAt: row.transactionDate
      }))
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// ========================================
// GLOBAL ADMIN GENEALOGY
// ADMIN ONLY
// ========================================

// GET /api/genealogy/admin/tree
exports.getAdminTree = async (req, res) => {
  try {
    const accounts = await getAllAccounts();
    const result = buildGlobalForest(accounts);

    return res.status(200).json({
      success: true,
      summary: {
        totalAccounts: result.totalAccounts,
        totalUserAccounts: result.totalUsers,
        totalMembers: result.totalMembers,
        totalRoots: result.roots.length
      },
      generationCounts: result.generationCounts,
      roots: result.roots,
      tree: result.tree
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// GET /api/genealogy/admin/overview
exports.getAdminOverview = async (req, res) => {
  try {
    const [accounts, transactions, adminCount, userCount, memberCount, totalCourses, totalKyc] =
      await Promise.all([
        getAllAccounts(),
        CommissionTransaction.find().lean(),
        require("../models/user").countDocuments({ role: "admin" }),
        require("../models/user").countDocuments({ role: "user" }),
        Member.countDocuments(),
        require("../models/course").countDocuments(),
        Member.countDocuments({ "bankDetails.kycStatus": { $in: ["pending", "approved", "rejected"] } })
      ]);

    const result = buildGlobalForest(accounts);
    const income = calculateIncome(transactions, await currentRates());

    return res.status(200).json({
      success: true,
      overview: {
        totalAccounts: result.totalAccounts,
        totalAdmins: adminCount,
        totalCourses, totalKyc,
        totalUsers: userCount,
        totalMembers: memberCount,
        totalRoots: result.roots.length,
        totalCommissionTransactions: transactions.length
      },
      generationCounts: result.generationCounts,
      commission: income
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// GET /api/genealogy/admin/members?page=1&limit=25&type=member
exports.getAdminMembers = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number(req.query.limit) || 25)
    );

    const type = String(req.query.type || "all").toLowerCase();
    const search = String(req.query.search || "").trim().toLowerCase();

    if (!["all", "admin", "user", "member"].includes(type)) {
      return res.status(400).json({
        success: false,
        message: "Invalid account type"
      });
    }

    const accounts = await getAllAccounts();
    const result = buildGlobalForest(accounts);

    let data = result.flatAccounts;

    if (type !== "all") {
      data = data.filter(
        (node) =>
          (node.modelName === "Member"
            ? "member"
            : node.account.role || "user") === type
      );
    }

    if (search) {
      data = data.filter((node) => {
        const account = node.account;

        return [
          account.name,
          account.email,
          account.memberId,
          account.referral_id,
          account.referralCode,
          account.phone
        ].some((value) =>
          String(value || "").toLowerCase().includes(search)
        );
      });
    }

    data.sort((a, b) =>
      new Date(b.account.createdAt || 0) -
      new Date(a.account.createdAt || 0)
    );

    const total = data.length;
    const paginated = data.slice(
      (page - 1) * limit,
      page * limit
    );

    const parentMap = new Map(
      result.flatAccounts.map((node) => [
        `${node.modelName}:${String(node.account._id)}`,
        node
      ])
    );

    const progress = await levelProgress(paginated);
    const responseData = paginated.map((node) => {
      const parent = node.parentIdentity
        ? parentMap.get(node.parentIdentity)
        : null;

      return {
        ...makeAccountView(
          node.account,
          node.modelName,
          node.generation
        ),
        sponsor: parent
          ? {
              name: parent.account.name || "",
              accountType:
                parent.modelName === "Member"
                  ? "member"
                  : parent.account.role || "user",
              referral_id:
                parent.account.referral_id ||
                parent.account.referralCode ||
                ""
            }
          : null,
        status: node.account.status || "active",
        ...progress(node),
        createdAt: node.account.createdAt || null
      };
    });

    return res.status(200).json({
      success: true,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      data: responseData
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// GET /api/genealogy/admin/income
exports.getAdminIncome = async (req, res) => {
  try {
    const transactions = await CommissionTransaction.find().lean();

    return res.status(200).json({
      success: true,
      totalTransactions: transactions.length,
      ...calculateIncome(transactions, await currentRates())
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// GET /api/genealogy/admin/transactions?page=1&limit=25
exports.getAdminTransactions = async (req, res) => {
  try {
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(
      100,
      Math.max(1, Number(req.query.limit) || 25)
    );

    const filter = {};

    if (req.query.generation) {
      const generation = Number(req.query.generation);

      if (
        !Number.isInteger(generation) ||
        generation < 1 ||
        generation > MAX_LEVEL
      ) {
        return res.status(400).json({
          success: false,
          message: "Generation must be between 1 and 6"
        });
      }

      filter.generation = generation;
    }

    if (req.query.transactionType) {
      if (
        !["commission", "refund_reversal"].includes(
          req.query.transactionType
        )
      ) {
        return res.status(400).json({
          success: false,
          message: "Invalid transaction type"
        });
      }

      filter.transactionType = req.query.transactionType;
    }

    if (req.query.status) {
      if (!["credited", "reversed"].includes(req.query.status)) {
        return res.status(400).json({
          success: false,
          message: "Invalid transaction status"
        });
      }

      filter.status = req.query.status;
    }

    const [total, transactions] = await Promise.all([
      CommissionTransaction.countDocuments(filter),
      CommissionTransaction.find(filter)
        .sort({ transactionDate: -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean()
    ]);

    return res.status(200).json({
      success: true,
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
      data: transactions.map(row => ({
        ...row, commissionAmountPaise: row.commissionAmount, createdAt: row.transactionDate
      }))
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

// This is a review list. Net commissions are not a bank balance or a transfer receipt.
exports.getPayoutEligibility = async (req, res) => {
  const page = Math.max(1, parseInt(req.query.page, 10) || 1);
  const limit = Math.max(1, Math.min(100, parseInt(req.query.limit, 10) || 25));
  const ids = await Purchase.distinct("buyerId", { ...activePurchase, buyerRole: "member" });
  const filter = { _id: { $in: ids }, status: "active" };
  const [members, total] = await Promise.all([
    Member.find(filter).select("name memberId bankDetails").sort({ memberId: 1 })
      .skip((page - 1) * limit).limit(limit).lean(),
    Member.countDocuments(filter)
  ]);
  const wallets = await balances(members.map(m => m._id));
  const data = members.map(m => {
    const wallet = wallets.get(String(m._id));
    const kyc = m.bankDetails?.kycStatus || "not_submitted";
    return { _id: m._id, memberId: m.memberId, name: m.name, kyc, ...wallet,
      status: payoutStatus(true, m.bankDetails, wallet.availablePaise) };
  });
  res.json({ success: true, page, total, totalPages: Math.ceil(total / limit), data });
};

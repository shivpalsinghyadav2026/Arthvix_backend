
const jwt = require("jsonwebtoken");
const User = require("../models/user");
const Member = require("../models/member");

const authenticate = async (req, res, next) => {
  try {
    const header = req.headers.authorization || "";

    const token = header.startsWith("Bearer ")
      ? header.split(" ")[1]
      : null;

    if (!token) {
      return res.status(401).json({
        message: "Authentication token is required."
      });
    }

    const decoded = jwt.verify(token, process.env.JWT_SECRET);

    // ========================================
    // MEMBER TOKEN VERIFICATION
    // ========================================

    if (decoded.role === "member") {
      const member = await Member.findById(decoded.id);

      if (!member) {
        return res.status(401).json({
          message: "Member not found."
        });
      }

      if (member.status !== "active") {
        return res.status(403).json({
          message: "Member account is inactive."
        });
      }

      req.user = {
        ...member.toObject(),
        role: "member"
      };

      return next();
    }

    // ========================================
    // ADMIN / USER TOKEN VERIFICATION
    // ========================================

    const user = await User.findById(decoded.id);

    if (!user) {
      return res.status(401).json({
        message: "User not found."
      });
    }

    if (decoded.role && decoded.role !== user.role) {
      return res.status(401).json({
        message: "The token role is invalid."
      });
    }

    req.user = user;

    return next();

  } catch (err) {
    console.error("Authentication Error:", err.message);

    return res.status(401).json({
      message: "The token is invalid or has expired."
    });
  }
};

// ========================================
// ROLE CHECK
// ========================================

authenticate.requireRole = (...roles) => {
  return (req, res, next) => {

    if (!req.user || !roles.includes(req.user.role)) {
      return res.status(403).json({
        message: "You are not authorized to access this resource."
      });
    }

    next();
  };
};

module.exports = authenticate;

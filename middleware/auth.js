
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

    // Member token verification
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

      req.user = member;
      req.user.role = "member";

      return next();
    }

    // Existing User/Admin token verification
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
    next();

  } catch (err) {
    return res.status(401).json({
      message: "The token is invalid or has expired."
    });
  }
};

authenticate.requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).json({
      message: "You are not authorized to access this resource."
    });
  }

  next();
};

module.exports = authenticate;

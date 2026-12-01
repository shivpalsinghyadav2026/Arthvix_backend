const jwt = require('jsonwebtoken');
const User = require('../models/user');

const signToken = (id, role) =>
  jwt.sign(
    { id, role },
    process.env.JWT_SECRET,
    {
      expiresIn: String(process.env.JWT_EXPIRES_IN || '7d').trim(),
    }
  );

exports.register = async (req, res) => {
  try {
    const { name, email, password } = req.body;
    if (!name || !email || !password) {
      return res.status(400).json({ message: 'Name, email, and password are required.' });
    }

    const exists = await User.findOne({ email });
    if (exists) return res.status(409).json({ message: 'An account with this email already exists.' });

    const user = await User.create({ name, email, password });
    const token = signToken(user._id, user.role);

    res.status(201).json({
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    res.status(400).json({ message: err.message });
  }
};

const handleLogin = async (req, res, requiredRole) => {
  try {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ message: 'Enter your email and password.' });
    }

    const user = await User.findOne({ email: email.toLowerCase() }).select('+password');
    if (
      !user ||
      !(await user.comparePassword(password)) ||
      user.role !== requiredRole
    ) {
      return res.status(401).json({
        message: requiredRole === 'admin'
          ? 'The admin email or password is incorrect.'
          : 'The email or password is incorrect.',
      });
    }

    const token = signToken(user._id, user.role);
    res.json({
      token,
      user: { id: user._id, name: user.name, email: user.email, role: user.role },
    });
  } catch (err) {
    res.status(500).json({ message: err.message });
  }
};

exports.login = (req, res) => handleLogin(req, res, 'user');
exports.adminLogin = (req, res) => handleLogin(req, res, 'admin');

exports.me = async (req, res) => {
  res.json({ user: req.user });
};
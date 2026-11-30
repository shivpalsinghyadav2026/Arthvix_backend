require("dotenv").config();
const mongoose = require("mongoose");
const User = require("./models/user");

const [name, email, password] = process.argv.slice(2);

if (!name || !email || !password) {
  console.log(
    'Usage: node seedAdmin.js "Admin Name" admin@example.com yourPassword',
  );
  process.exit(1);
}

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    const existing = await User.findOne({ email: email.toLowerCase() });
    if (existing) {
      existing.role = "admin";
      await existing.save();
      console.log(`Existing user ${email} is now an admin`);
    } else {
      await User.create({ name, email, password, role: "admin" });
      console.log(`Admin created: ${email}`);
    }
  } catch (err) {
    console.error("Error:", err.message);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
})();
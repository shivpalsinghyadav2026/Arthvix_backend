require("dotenv").config();
const mongoose = require("mongoose");
const Package = require("./models/package");

// EDIT these names and prices to your real packages before running
const packages = [
  { name: "Silver", price: 999 },
  { name: "Gold", price: 1999 },
  { name: "Diamond", price: 4999 },
];

(async () => {
  try {
    await mongoose.connect(process.env.MONGO_URI);

    for (const p of packages) {
      // upsert: re-running the script updates the price instead of creating duplicates
      await Package.findOneAndUpdate({ name: p.name }, p, {
        upsert: true,
        new: true,
      });
      console.log(`Saved package: ${p.name} - Rs ${p.price}`);
    }
  } catch (err) {
    console.error("Error:", err.message);
  } finally {
    await mongoose.disconnect();
    process.exit(0);
  }
})();

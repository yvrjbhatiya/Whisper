require("dotenv").config();
const mongoose = require("mongoose");


mongoose.connect(process.env.MONGO, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
});
const db = mongoose.connection;
db.on("error", console.error.bind(console, "MongoDB connection error:"));
db.once("open", () => {
  console.log("Connected to MongoDB");
  // Earlier versions required a unique email. Drop that index, otherwise the second
  // account created without an email would collide on "null". Harmless if it's already gone.
  db.collection("users").dropIndex("email_1").catch(() => {});
});

module.exports = db;

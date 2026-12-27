require("dotenv").config();
const mongoose = require("mongoose");
const { logError } = require("../services/safeLog");
const poolSize = Number(process.env.MONGO_MAX_POOL_SIZE || 30);


mongoose.connect(process.env.MONGO, {
  useNewUrlParser: true,
  useUnifiedTopology: true,
  maxPoolSize: Number.isSafeInteger(poolSize) && poolSize > 0 ? poolSize : 30,
  waitQueueTimeoutMS: 5000,
  ...(process.env.MONGO_AUTO_INDEX === "false" && { autoIndex: false }),
});
const db = mongoose.connection;
db.on("error", (error) => logError("MongoDB connection failed", error));
db.once("open", () => {
  console.log("Connected to MongoDB");
});

module.exports = db;

const mongoose = require("mongoose");

const reportSchema = new mongoose.Schema({
  reporter: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  reportedUser: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true },
  reason: { type: String, enum: ["spam", "harassment", "impersonation", "other"], required: true },
  details: { type: String, maxlength: 500, default: "" },
  status: { type: String, enum: ["pending", "reviewed"], default: "pending" },
}, { timestamps: true });

module.exports = mongoose.model("Report", reportSchema);

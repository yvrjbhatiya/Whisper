const { logError } = require("../services/safeLog");
const errorMiddleware = (err, req, res, next) => {
  if (res.headersSent) return next(err);
  if (err.type === "entity.parse.failed") return res.status(400).json({ error: "That request couldn't be read. Please try again." });
  if (err.type === "entity.too.large") return res.status(413).json({ error: "That request is too large." });

  const status = err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500) logError("API request failed", err);
  res.status(status).json({
    error: status < 500 && err.message ? err.message : "Something went wrong on our side. Please try again in a moment.",
  });
};

module.exports = errorMiddleware;

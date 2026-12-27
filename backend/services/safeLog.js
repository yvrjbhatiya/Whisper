const safeTypes = new Set(["Error", "TypeError", "MongoServerError", "MongoNetworkError", "MongooseServerSelectionError", "ValidationError", "CastError"]);

function logError(operation, error) {
  const type = safeTypes.has(error?.name) ? error.name : "Error";
  const code = Number.isSafeInteger(error?.code) ? error.code : undefined;
  console.error(operation, code === undefined ? { type } : { type, code });
}

module.exports = { logError };

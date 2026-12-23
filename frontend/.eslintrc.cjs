module.exports = {
  root: true,
  env: { browser: true, es2022: true },
  parserOptions: { ecmaVersion: "latest", sourceType: "module", ecmaFeatures: { jsx: true } },
  plugins: ["react-hooks"],
  extends: ["eslint:recommended", "plugin:react-hooks/recommended"],
  ignorePatterns: ["dist", "android", "node_modules"],
  rules: { "no-unused-vars": ["error", { argsIgnorePattern: "^[A-Z_]", varsIgnorePattern: "^[A-Z_]" }] },
};

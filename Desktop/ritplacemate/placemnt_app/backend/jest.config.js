module.exports = {
  testEnvironment: "node",
  roots: ["<rootDir>/tests"],
  setupFilesAfterEnv: ["<rootDir>/tests/jest.setup.js"],
  clearMocks: true,
  collectCoverageFrom: [
    "src/**/*.js",
    "!src/seed.js",
  ],
  coverageDirectory: "coverage",
};

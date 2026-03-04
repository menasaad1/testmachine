import type { Config } from "jest";

const config: Config = {
  moduleFileExtensions: ["js", "json", "ts"],
  rootDir: ".",
  testMatch: ["<rootDir>/test/integration/**/*.integration.spec.ts"],
  transform: {
    "^.+\\.(t|j)s$": "ts-jest"
  },
  testEnvironment: "node",
  moduleNameMapper: {
    "^@/(.*)$": "<rootDir>/src/$1"
  },
  setupFiles: ["<rootDir>/test/integration/preload.ts"],
  setupFilesAfterEnv: ["<rootDir>/test/integration/setup.ts"]
};

export default config;

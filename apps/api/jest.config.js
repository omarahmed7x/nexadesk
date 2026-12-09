module.exports = {
  preset: 'ts-jest',
  testEnvironment: 'node',
  rootDir: 'src',
  testRegex: '.*\\.spec\\.ts$',
  moduleNameMapper: { '^@nexadesk/shared$': '<rootDir>/../../../packages/shared/src/index.ts' }
};

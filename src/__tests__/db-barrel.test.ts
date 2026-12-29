import * as barrel from '@/db';

jest.mock('@/db/native', () => ({
  isDatabaseAvailable: true,
  openNativeConnection: jest.fn(),
  readSecret: jest.fn(),
  writeSecret: jest.fn(),
  secureRandomBytes: jest.fn(),
  databaseFileExists: jest.fn(),
}));

describe('@/db barrel', () => {
  it('does not export openDatabase or forgetDatabaseForTests, so app code goes through getDatabase', () => {
    expect(barrel).not.toHaveProperty('openDatabase');
    expect(barrel).not.toHaveProperty('forgetDatabaseForTests');
    expect(barrel).not.toHaveProperty('closeDatabase');
    expect(typeof barrel.getDatabase).toBe('function');
  });
});

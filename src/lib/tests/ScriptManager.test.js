jest.dontMock('../ScriptManager');
jest.mock('../ServerConfigStorage', () => jest.fn());

const ScriptManager = require('../ScriptManager').default;
const StoragePreferences = require('../StoragePreferences');

describe('ScriptManager with server storage', () => {
  let manager;

  beforeEach(() => {
    StoragePreferences.prefersServerStorage.mockReturnValue(true);
    manager = new ScriptManager({ applicationId: 'app' });
    manager.serverStorage = {
      isServerConfigEnabled: () => true,
      getConfigsByPrefix: jest.fn().mockResolvedValue({
        'console.js.script.a': { name: 'A', order: 0 },
        'console.js.script.b': { name: 'B', order: 1 },
      }),
      setConfig: jest.fn(),
      deleteConfig: jest.fn(),
    };
    // Only the next read fails; later requests succeed
    manager.serverStorage.getConfigsByPrefix.mockRejectedValueOnce(new Error('offline'));
  });

  ['openScript', 'closeScript', 'deleteScript'].forEach(method => {
    it(`${method} does not delete scripts if reading them fails`, async () => {
      await expect(manager[method]('app', 'a', 0)).rejects.toThrow('offline');
      expect(manager.serverStorage.deleteConfig).not.toHaveBeenCalled();
    });
  });

  it('updateScriptOrder does not delete scripts if reading them fails', async () => {
    await expect(manager.updateScriptOrder('app', [])).rejects.toThrow('offline');
    expect(manager.serverStorage.deleteConfig).not.toHaveBeenCalled();
  });
});

/**
 * @jest-environment jsdom
 */
/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import './polyfillTextEncoder';
import React from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';
import Parse from 'parse';
import Playground from '../../dashboard/Data/Playground/Playground.react';
import ParseApp from '../ParseApp';
import ScriptManager from '../ScriptManager';
import { setStoragePreference } from '../StoragePreferences';
import { CurrentApp } from '../../context/currentApp';
import { click, dispatchMouseEvent, waitFor } from './domHelpers';

const configClass = 'DashboardConfig';

let container;
let root;
let app;
let appCount = 0;
// The settings of the dashboard on the server, and the ones that were deleted there
let rows;
let rowCount = 0;
let deletedRows;
// The number of requests that the server has not answered yet
let pendingRequests;

// A server that only stores the settings of the dashboard
async function request(method, path, data) {
  pendingRequests++;
  try {
    // Every response arrives in a task of its own
    await new Promise(resolve => setTimeout(resolve));
    const [route, className, objectId] = path.split('/');
    if (route !== 'classes' || className !== configClass) {
      throw new Error(`Unexpected request ${method} ${path}`);
    }
    if (method === 'GET') {
      // The settings are queried by their key or by the prefix of the keys of scripts
      const { key } = data.where;
      const results = rows.filter(row => typeof key !== 'string' || row.key === key);
      return { results: JSON.parse(JSON.stringify(results)) };
    }
    if (method === 'DELETE') {
      deletedRows.push(...rows.filter(row => row.objectId === objectId));
      rows = rows.filter(row => row.objectId !== objectId);
      return {};
    }
    // The fields that the dashboard unsets are not stored
    const fields = Object.fromEntries(Object.entries(data).filter(([, value]) => value?.__op !== 'Delete'));
    if (method === 'POST') {
      const row = { ...fields, objectId: `row${++rowCount}` };
      rows.push(row);
      return { objectId: row.objectId, createdAt: new Date().toISOString() };
    }
    Object.assign(rows.find(row => row.objectId === objectId), fields);
    return { updatedAt: new Date().toISOString() };
  } finally {
    pendingRequests--;
  }
}

// Every test has its own app, so that its tabs are stored under a key of their own
function createApp(isOnServer) {
  app = new ParseApp({
    appName: 'App',
    appId: `playgroundApp${appCount++}`,
    masterKey: 'masterKey',
    serverURL: 'http://localhost/parse',
    supportedPushLocales: [],
    config: isOnServer ? { className: configClass } : undefined,
  });
  if (isOnServer) {
    setStoragePreference(app.applicationId, 'server');
  }
}

// Waits until the page has finished its writes, which it does not wait for itself
async function settle() {
  for (let idleChecks = 0; idleChecks < 2; idleChecks = pendingRequests ? 0 : idleChecks + 1) {
    await new Promise(resolve => setTimeout(resolve, 5));
  }
}

// The name, the code and the position of the scripts that the JS Console would load, in the order of their names
async function getScripts() {
  const scripts = await new ScriptManager(app).getScripts(app.applicationId);
  return scripts
    .map(({ name, code, order }) => ({ name, code, order }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

const getTabs = () => [...container.querySelectorAll('.tab')];

// Shows the JS Console with the tabs that are stored, or with its first tab if none is stored
async function showConsole(scripts = []) {
  await new ScriptManager(app).saveScripts(app.applicationId, scripts);
  root.render(
    <CurrentApp.Provider value={app}>
      <Playground />
    </CurrentApp.Provider>
  );
  await settle();
  await waitFor(() => expect(getTabs()).toHaveLength(scripts.length || 1));
}

function closeTab(name) {
  const tab = getTabs().find(({ firstChild }) => firstChild.textContent === name);
  dispatchMouseEvent(tab.querySelector('button'), 'click');
}

async function chooseInMenu(item) {
  await click('Edit');
  await click(item);
  await settle();
}

beforeEach(() => {
  rows = [];
  deletedRows = [];
  pendingRequests = 0;
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  // React warns about the legacy lifecycle methods of a component of the page
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  // jsdom does not implement the question that the page asks before it discards code
  jest.spyOn(window, 'confirm').mockReturnValue(true);
  container = document.createElement('div');
  document.body.appendChild(container);
  // After a click of a user, React renders between the listeners of different elements. It can't do that after a
  // click that is dispatched, so render before and after the listeners of React.
  container.addEventListener('click', () => flushSync(), true);
  root = createRoot(container);
  container.addEventListener('click', () => flushSync());
});

afterEach(() => {
  root.unmount();
  container.remove();
  window.localStorage.clear();
  jest.restoreAllMocks();
});

describe.each([
  ['in the browser', false],
  ['on the server', true],
])('JS Console with its tabs stored %s', (_, isOnServer) => {
  beforeEach(() => {
    createApp(isOnServer);
  });

  it.each([
    ['with code', 'console.log(2);'],
    ['without code', ''],
  ])('keeps a saved tab %s that is closed when another tab is saved', async (_, code) => {
    await showConsole([
      { id: 'tab1', name: 'Tab 1', code: 'console.log(1);', saved: true, order: 0 },
      { id: 'tab2', name: 'Tab 2', code, saved: true, order: 1 },
    ]);
    closeTab('Tab 2');
    await settle();
    expect(window.confirm).not.toHaveBeenCalled();

    await chooseInMenu('Save Tab');

    expect(await getScripts()).toEqual([
      { name: 'Tab 1', code: 'console.log(1);', order: 0 },
      { name: 'Tab 2', code, order: undefined },
    ]);
    expect(deletedRows).toEqual([]);
  });

  describe('with a tab that was never saved', () => {
    const savedTab = { id: 'tab1', name: 'Tab 1', code: 'console.log(1);', saved: true, order: 0 };
    const unsavedTab = { id: 'tab2', name: 'Tab 2', code: 'console.log(2);', saved: false, order: 1 };
    const stored = ({ name, code, order }) => ({ name, code, order });

    it('asks before the tab is closed and does not keep it', async () => {
      await showConsole([savedTab, unsavedTab]);

      closeTab(unsavedTab.name);
      await settle();

      expect(window.confirm).toHaveBeenCalledTimes(1);
      expect(window.confirm.mock.calls[0][0]).toContain(unsavedTab.name);
      expect(getTabs()).toHaveLength(1);
      expect(await getScripts()).toEqual([stored(savedTab)]);
    });

    it('keeps the tab open if the question is not confirmed', async () => {
      window.confirm.mockReturnValue(false);
      await showConsole([savedTab, unsavedTab]);

      closeTab(unsavedTab.name);
      await settle();

      expect(getTabs()).toHaveLength(2);
      expect(await getScripts()).toEqual([stored(savedTab), stored(unsavedTab)]);
    });

    it('closes the tab without a question if it has no code and does not keep it', async () => {
      await showConsole([savedTab, { ...unsavedTab, code: '' }]);

      closeTab(unsavedTab.name);
      await settle();

      expect(window.confirm).not.toHaveBeenCalled();
      expect(getTabs()).toHaveLength(1);
      expect(await getScripts()).toEqual([stored(savedTab)]);
    });
  });

  it('stores a new tab that is saved, and the other open tab', async () => {
    await showConsole();
    await chooseInMenu('New Tab');

    await chooseInMenu('Save Tab');

    expect((await getScripts()).map(({ name, order }) => ({ name, order }))).toEqual([
      { name: 'Tab 1', order: 0 },
      { name: 'Tab 2', order: 1 },
    ]);
  });
});

describe('JS Console', () => {
  it('stores a saved tab in place of an entry in the browser storage that is not a list', async () => {
    createApp(false);
    await showConsole([{ id: 'tab1', name: 'Tab 1', code: 'console.log(1);', saved: true, order: 0 }]);
    const { localStorage } = window;
    const key = Object.keys(localStorage).find(name => localStorage.getItem(name).includes('Tab 1'));
    localStorage.setItem(key, 'null');

    await chooseInMenu('Save Tab');

    expect(await getScripts()).toEqual([{ name: 'Tab 1', code: 'console.log(1);', order: 0 }]);
  });
});

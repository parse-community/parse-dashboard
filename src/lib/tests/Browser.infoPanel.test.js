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
import { createRoot } from 'react-dom/client';
import { MemoryRouter, Route, Routes } from 'react-router';
import Parse from 'parse';
import * as AJAX from '../AJAX';
import ParseApp from '../ParseApp';
import { CurrentApp } from '../../context/currentApp';

// Dragging column headers is not tested here, and Jest can't load these ESM-only packages
jest.mock('react-dnd', () => ({
  DndProvider: ({ children }) => children,
  useDrag: () => [{}, () => {}],
  useDrop: () => [{}, () => {}],
}));
jest.mock('react-dnd-html5-backend', () => ({ HTML5Backend: {} }));

const Browser = require('../../dashboard/Data/Browser/Browser.react').default;
const GraphPreferencesManager = require('../GraphPreferencesManager').default;

// These tests render without act(), because it changes when React applies state
// updates, and that timing decides whether the info panels stay open.

const appConfig = {
  appName: 'App',
  appId: 'appId',
  masterKey: 'masterKey',
  serverURL: 'http://localhost/parse',
  supportedPushLocales: [],
  serverInfo: {
    features: {
      schemas: {
        addField: true,
        removeField: true,
        addClass: true,
        removeClass: true,
        clearAllDataFromClass: true,
        exportClass: false,
        editClassLevelPermissions: true,
        editPointerPermissions: true,
      },
    },
  },
  infoPanel: [{ title: 'Details', classes: ['Item'], cloudCodeFunction: 'panel' }],
  scripts: [{ title: 'Increment', classes: ['Item'], cloudCodeFunction: 'increment' }],
};

const schema = {
  className: 'Item',
  fields: {
    objectId: { type: 'String' },
    name: { type: 'String' },
    count: { type: 'Number' },
  },
  classLevelPermissions: {},
};

// A class without rows
const otherSchema = {
  className: 'Other',
  fields: { objectId: { type: 'String' } },
  classLevelPermissions: {},
};

let container;
let root;
let rows;
let cloudFunctions;
// Tells which requests a test holds back, to control when their responses arrive
let isHeldBack;
// Callbacks that release the responses that are held back
let heldResponses;

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  // Every response arrives in a task of its own
  await new Promise(resolve => setTimeout(resolve));
  // The server answers a request when it arrives, also if its response is held back
  const response = respond(method, path, data);
  if (isHeldBack(path, data)) {
    await new Promise(resolve => heldResponses.push(resolve));
  }
  return response;
}

function respond(method, path, data) {
  if (path.startsWith('functions/')) {
    const row = rows.find(({ objectId }) => objectId === data.object.objectId);
    return { result: cloudFunctions[path.replace('functions/', '')](row) };
  }
  switch (path) {
    case 'schemas':
    case 'schemas/':
      return { results: [schema, otherSchema] };
    case 'classes/Item': {
      const ids = data.where.objectId?.$in;
      const results = rows.filter(({ objectId }) => !ids || ids.includes(objectId));
      return data.count
        ? { results: [], count: results.length }
        : { results: results.map(row => ({ ...row })) };
    }
    case 'classes/Other':
      return data.count ? { results: [], count: 0 } : { results: [] };
    case 'purge/Item':
      rows = [];
      return {};
    case 'classes/DashboardConfig':
      return { results: [] };
    case 'config':
      return { params: {} };
    default:
      throw new Error(`Unexpected request ${method} ${path}`);
  }
}

// Retries until the callback does not throw, and returns its result
async function waitFor(callback) {
  const deadline = Date.now() + 3_000;
  for (;;) {
    try {
      return callback();
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
}

// The innermost element with the text
function getByText(text) {
  const element = [...document.body.querySelectorAll('*')].find(
    ({ children, textContent }) =>
      textContent === text && [...children].every(child => child.textContent !== text)
  );
  if (!element) {
    throw new Error(`No element with the text "${text}"`);
  }
  return element;
}

function dispatchMouseEvent(element, type, options) {
  element.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...options })
  );
}

async function click(text) {
  dispatchMouseEvent(await waitFor(() => getByText(text)), 'click');
}

// Runs the script from the context menu of the element
async function runScript(element) {
  dispatchMouseEvent(element, 'contextmenu');
  dispatchMouseEvent(await waitFor(() => getByText('Scripts')), 'mouseover');
  await click('Increment');
}

function getPanelHeader(index) {
  return container.querySelectorAll('.panelHeader')[index];
}

// The reload button of the info panel that is loading
function getReloadButton() {
  const button = container.querySelector('.reloadButton');
  if (!button) {
    throw new Error('No reload button');
  }
  return button;
}

// Ticks the checkbox of a table row, which does not select the row
function checkRow(index) {
  dispatchMouseEvent(container.querySelectorAll('.tableRow input[type="checkbox"]')[index], 'click');
}

// The text that each open info panel shows
function getPanels() {
  return [...container.querySelectorAll('.resizablePanel [tabindex="0"]')].map(
    panel => (panel.querySelector('.text-element') || panel).textContent
  );
}

// Records for which rows the data of the info panels is requested
function recordPanelRequests() {
  const requestedRows = [];
  const { panel } = cloudFunctions;
  cloudFunctions.panel = row => {
    requestedRows.push(row.name);
    return panel(row);
  };
  return requestedRows;
}

// The values in the last column of the table
function getTableCounts() {
  return [...container.querySelectorAll('.tableRow')].map(row => row.lastChild.textContent);
}

// Renders the data browser and selects a row, or none if it is null
async function renderBrowser({ panelCount = 3, row = 'A' } = {}) {
  window.localStorage.setItem('aggregationPanelVisible', 'true');
  window.localStorage.setItem('aggregationPanelCount', `${panelCount}`);
  root.render(
    <MemoryRouter initialEntries={['/apps/App/browser/Item']}>
      <CurrentApp.Provider value={new ParseApp(appConfig)}>
        <Routes>
          <Route path="/apps/:appId/browser/:className" element={<Browser />} />
        </Routes>
      </CurrentApp.Provider>
    </MemoryRouter>
  );
  if (!row) {
    await waitFor(() => expect(getTableCounts()).toHaveLength(rows.length));
    return;
  }
  await click(row);
  const panels = ['A: 0', 'B: 0', 'C: 0', 'D: 0'];
  const first = panels.indexOf(`${row}: 0`);
  await waitFor(() => expect(getPanels()).toEqual(panels.slice(first, first + panelCount)));
}

beforeEach(() => {
  rows = ['A', 'B', 'C', 'D'].map(name => ({ objectId: `id${name}`, name, count: 0 }));
  cloudFunctions = {
    panel: ({ name, count }) => ({
      panel: {
        segments: [{ title: 'Details', items: [{ type: 'text', text: `${name}: ${count}` }] }],
      },
    }),
    increment: row => {
      row.count++;
      return 'Incremented';
    },
  };
  isHeldBack = () => false;
  heldResponses = [];
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  jest.spyOn(AJAX, 'get').mockResolvedValue({ apps: [appConfig] });
  jest.spyOn(AJAX, 'abortableGet').mockReturnValue({ promise: Promise.resolve({}) });
  window.fetch = jest.fn().mockResolvedValue({ headers: new Headers() });
  // jsdom does not implement scrolling
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  window.scrollTo = jest.fn();
  // React warns about the legacy lifecycle methods of these components
  jest.spyOn(console, 'warn').mockImplementation(() => {});

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
  window.localStorage.clear();
  jest.restoreAllMocks();
});

describe('Info panels of the data browser', () => {
  it('stay open when a script runs', async () => {
    await renderBrowser();

    await runScript(getByText('A'));

    await waitFor(() => expect(getTableCounts()).toEqual(['1', '0', '0', '0']));
    await waitFor(() => expect(getPanels()).toEqual(['A: 1', 'B: 0', 'C: 0']));
  });

  it('show the new data of an object that is displayed but not selected', async () => {
    await renderBrowser();

    await runScript(getPanelHeader(1));

    await waitFor(() => expect(getTableCounts()).toEqual(['0', '1', '0', '0']));
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 1', 'C: 0']));
  });

  it('stay open when another script runs before the rows are refreshed', async () => {
    await renderBrowser();
    isHeldBack = (path, data) => path === 'classes/Item' && !!data.where.objectId;

    await runScript(getPanelHeader(0));
    await runScript(getPanelHeader(1));
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    heldResponses[0]();
    await waitFor(() => expect(getTableCounts()).toEqual(['1', '0', '0', '0']));
    heldResponses[1]();
    await waitFor(() => expect(getTableCounts()).toEqual(['1', '1', '0', '0']));

    await waitFor(() => expect(getPanels()).toEqual(['A: 1', 'B: 1', 'C: 0']));
  });

  it('keep the data that arrives together with the result of a script', async () => {
    await renderBrowser();
    isHeldBack = (path, data) =>
      path === 'functions/increment' || data?.object?.objectId === 'idD';

    // Moves the panels to the rows B, C and D, of which D is not loaded yet
    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await runScript(getPanelHeader(0));
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    heldResponses.forEach(release => release());

    await waitFor(() => expect(getTableCounts()).toEqual(['0', '1', '0', '0']));
    await waitFor(() => expect(getPanels()).toEqual(['B: 1', 'C: 0', 'D: 0']));
  });

  it('ignore data that was requested before a script ran', async () => {
    await renderBrowser();
    isHeldBack = path => path === 'functions/panel';

    // The second script runs while the panel is still loading after the first one
    await runScript(getPanelHeader(1));
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await runScript(getPanelHeader(1));
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    heldResponses[1]();
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 2', 'C: 0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(getPanels()).toEqual(['A: 0', 'B: 2', 'C: 0']);
  });

  it('ignore data that was prefetched before a script ran', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 1 });
    // Holds back the request that prefetches D
    isHeldBack = (path, data) => data?.object?.objectId === 'idD' && !heldResponses.length;
    // Selecting one row after the other starts prefetching
    await click('B');
    await click('C');
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    await click('D');
    await runScript(getByText('D'));
    await waitFor(() => expect(getPanels()).toEqual(['D: 1']));
    heldResponses[0]();
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0']));
    await click('D');

    await waitFor(() => expect(getPanels()).toEqual(['D: 1']));
  });

  it('are cleared when the table is reloaded after a script', async () => {
    window.localStorage.setItem('reloadDataTableAfterScript', 'true');
    await renderBrowser();

    await runScript(getByText('A'));

    await waitFor(() => expect(getTableCounts()).toEqual(['1', '0', '0', '0']));
    expect(getPanels()).toEqual(['No object selected.']);
  });

  it('are cleared when all rows are deleted', async () => {
    // React reports menu props that the Edit menu passes to its placeholder elements
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBrowser();

    await click('Edit');
    await click('Delete all rows');
    const input = await waitFor(() => document.querySelector('input[placeholder="delete all"]'));
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, 'delete all');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    await click('Delete');

    await waitFor(() => expect(getTableCounts()).toEqual([]));
    expect(getPanels()).toEqual(['No object selected.']);
  });

  it.each([
    [
      'fails',
      'Object not found.',
      () => {
        throw new Parse.Error(Parse.Error.OBJECT_NOT_FOUND, 'Object not found.');
      },
    ],
    ['returns malformed data', 'Improper JSON format', () => ({})],
  ])('show an error note if the panel function %s after a script', async (_, note, panel) => {
    await renderBrowser({ panelCount: 1 });
    const { panel: workingPanel } = cloudFunctions;
    cloudFunctions.panel = panel;

    await runScript(getByText('A'));

    await waitFor(() => getByText(note));
    expect(getPanels()).toEqual(['No object selected.']);
    // Selecting the row again loads its data
    cloudFunctions.panel = workingPanel;
    await click('A');
    await waitFor(() => expect(getPanels()).toEqual(['A: 1']));
  });

  it('stay open if the panel function returns malformed data for one of them', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBrowser();
    cloudFunctions.panel = () => ({ message: 'Archived' });

    await runScript(getPanelHeader(1));

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'No object selected.', 'C: 0']));
  });

  it('show the data of their own object after a row with cached data is selected', async () => {
    await renderBrowser({ panelCount: 2, row: 'B' });

    // The data of C is cached, because it was displayed next to B
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0', 'D: 0']));
    await click('A');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0']));
  });

  it('ignore the data of an object that is not selected anymore', async () => {
    await renderBrowser({ panelCount: 1 });
    isHeldBack = (path, data) => data?.object?.objectId === 'idB';

    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(getPanels()).toEqual(['C: 0']);
  });

  it('ignore malformed data of an object that is not selected anymore', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBrowser({ panelCount: 1 });
    const { panel } = cloudFunctions;
    cloudFunctions.panel = row => (row.name === 'B' ? {} : panel(row));
    isHeldBack = (path, data) => data?.object?.objectId === 'idB';

    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(getPanels()).toEqual(['C: 0']);
  });

  it('ignore malformed data of an object that is not selected anymore after a panel was removed', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBrowser({ panelCount: 1 });
    await click('Add Panel');
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0']));
    await click('Remove Panel');
    await click('B');
    await waitFor(() => expect(getPanels()).toEqual(['B: 0']));
    const { panel } = cloudFunctions;
    cloudFunctions.panel = row => (row.name === 'A' ? {} : panel(row));
    isHeldBack = (path, data) => data?.object?.objectId === 'idA';

    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(getPanels()).toEqual(['C: 0']);
  });

  it('show the data of their own object when a panel is added while it loads', async () => {
    // Keeps the panel of B displayed when C is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser({ panelCount: 1 });
    // Holds back the first request for the data of B, which is sent when B is selected
    isHeldBack = (path, data) => data?.object?.objectId === 'idB' && !heldResponses.length;

    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('Add Panel');
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['', 'C: 0']));
    heldResponses[0]();

    await waitFor(() => expect(getPanels()).toEqual(['B: 0', 'C: 0']));
  });

  it('show the data of the selected object when a panel is removed', async () => {
    // Keeps the panel of A displayed when B is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser({ panelCount: 2, row: 'C' });
    // Holds back the first request for the data of A, which is sent when A is selected
    isHeldBack = (path, data) => data?.object?.objectId === 'idA' && !heldResponses.length;

    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('B');
    heldResponses[0]();
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0']));
    await click('Remove Panel');

    await waitFor(() => expect(getPanels()).toEqual(['B: 0']));
  });

  it('can be added while no row is selected', async () => {
    await renderBrowser({ panelCount: 1, row: null });

    await click('Add Panel');

    await waitFor(() => getByText('Hide 2 Panels'));
    expect(getPanels()).toEqual(['No object selected.']);
    await click('A');
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0']));
  });

  it('show the next row in a panel that is added while a range of cells is selected', async () => {
    await renderBrowser({ panelCount: 2 });
    dispatchMouseEvent(getByText('B'), 'click', { shiftKey: true });
    await waitFor(() => expect(getPanels()).toEqual(['B: 0', 'C: 0']));

    await click('Add Panel');

    await waitFor(() => expect(getPanels()).toEqual(['B: 0', 'C: 0', 'D: 0']));
  });

  it('do not show rows of earlier panels when a panel is added while no row is selected', async () => {
    await renderBrowser({ panelCount: 2 });
    await click('Remove Panel');
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0']));
    dispatchMouseEvent(getByText('D'), 'click', { shiftKey: true });
    await waitFor(() => expect(getPanels()).toEqual(['No object selected.']));

    await click('Add Panel');

    await waitFor(() => getByText('Hide 2 Panels'));
    expect(getPanels()).toEqual(['No object selected.']);
  });

  it('stay open when a panel is removed that shows no row', async () => {
    await renderBrowser({ panelCount: 3, row: 'C' });
    expect(getPanels()).toEqual(['C: 0', 'D: 0']);

    await click('Remove Panel');
    await waitFor(() => getByText('Hide 2 Panels'));
    expect(getPanels()).toEqual(['C: 0', 'D: 0']);

    await click('Remove Panel');
    await waitFor(() => getByText('Hide Panel'));
    expect(getPanels()).toEqual(['C: 0']);
  });

  it('show the new data of an object after a script ran while they were hidden', async () => {
    await renderBrowser();

    await click('Hide 3 Panels');
    await runScript(getByText('A'));
    await waitFor(() => expect(getTableCounts()).toEqual(['1', '0', '0', '0']));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 1', 'B: 0', 'C: 0']));
  });

  it('show the new data of an object that is not selected after a script ran while they were hidden', async () => {
    await renderBrowser();

    await click('Hide 3 Panels');
    checkRow(1);
    await click('Script');
    await click('Run script on selected row...');
    await click('Run');
    await waitFor(() => expect(getTableCounts()).toEqual(['0', '1', '0', '0']));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 1', 'C: 0']));
  });

  it('show the data of a displayed object that arrives after another row was selected', async () => {
    // Keeps the panel of A displayed when B is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser();
    await click('Hide 3 Panels');
    await runScript(getByText('A'));
    await waitFor(() => expect(getTableCounts()).toEqual(['1', '0', '0', '0']));
    isHeldBack = (path, data) => data?.object?.objectId === 'idA';

    await click('Show 3 Panels');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('B');
    heldResponses[0]();

    await waitFor(() => expect(getPanels()).toEqual(['A: 1', 'B: 0', 'C: 0']));
  });

  it('do not request data again that is still loading when they are shown', async () => {
    await renderBrowser();
    isHeldBack = (path, data) => path === 'functions/panel' && data.object.objectId === 'idC';
    await runScript(getPanelHeader(2));
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    await click('Hide 3 Panels');
    await click('Show 3 Panels');
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(heldResponses).toHaveLength(1);
  });

  it('ignore data that was requested for the selected object before a script ran', async () => {
    // Keeps the panel of A displayed when B is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser({ panelCount: 2, row: 'C' });
    // Holds back the first request for the data of A, which is sent when A is selected
    isHeldBack = (path, data) => data?.object?.objectId === 'idA' && !heldResponses.length;

    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('B');
    await runScript(getPanelHeader(0));
    await waitFor(() => expect(getPanels()).toEqual(['A: 1', 'B: 0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(getPanels()).toEqual(['A: 1', 'B: 0']);
  });

  it('stop loading when a script runs on an object that is reloading', async () => {
    await renderBrowser({ panelCount: 2 });
    // Holds back the next two requests for the data of B
    isHeldBack = (path, data) =>
      path === 'functions/panel' && data.object.objectId === 'idB' && heldResponses.length < 2;

    await runScript(getPanelHeader(1));
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    // The reload button appears after 3 seconds of loading
    await new Promise(resolve => setTimeout(resolve, 3_000));
    dispatchMouseEvent(await waitFor(getReloadButton), 'click');
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    await runScript(getPanelHeader(1));

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 2']));
  }, 10_000);

  it('show the new data after the table was reloaded while they were hidden', async () => {
    await renderBrowser();

    await click('Hide 3 Panels');
    rows.forEach(row => (row.count = 5));
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['5', '5', '5', '5']));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 5', 'B: 5', 'C: 5']));
  });

  it('show the new data after a script reloaded the table while they were hidden', async () => {
    window.localStorage.setItem('reloadDataTableAfterScript', 'true');
    await renderBrowser();

    await click('Hide 3 Panels');
    await runScript(getByText('A'));
    await waitFor(() => expect(getTableCounts()).toEqual(['1', '0', '0', '0']));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 1', 'B: 0', 'C: 0']));
  });

  it('show the new data after the table was refreshed again while it was loading', async () => {
    await renderBrowser();
    await click('Hide 3 Panels');
    // Holds back the rows of the table
    isHeldBack = (path, data) => path === 'classes/Item' && !data.count;
    await click('Refresh');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('Show 3 Panels');
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0', 'C: 0']));
    await click('Hide 3 Panels');

    rows.forEach(row => (row.count = 5));
    await click('Refresh');
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    heldResponses.forEach(release => release());
    await waitFor(() => expect(getTableCounts()).toEqual(['5', '5', '5', '5']));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 5', 'B: 5', 'C: 5']));
  });

  it('show the new data when another browser tab shows them after the table was reloaded', async () => {
    await renderBrowser();

    await click('Hide 3 Panels');
    rows.forEach(row => (row.count = 5));
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['5', '5', '5', '5']));
    // The other tab changes the local storage, which this tab reads when it renders again
    window.localStorage.setItem('aggregationPanelVisible', 'true');
    checkRow(3);

    await waitFor(() => expect(getPanels()).toEqual(['A: 5', 'B: 5', 'C: 5']));
  });

  it('request the data of each row once when they are shown after the table was reloaded', async () => {
    await renderBrowser();
    await click('Hide 3 Panels');
    rows.forEach(row => (row.count = 5));
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['5', '5', '5', '5']));
    const requestedRows = recordPanelRequests();

    await click('Show 3 Panels');
    await waitFor(() => expect(getPanels()).toEqual(['A: 5', 'B: 5', 'C: 5']));

    expect(requestedRows).toEqual(['A', 'B', 'C']);
  });

  it('request the data of each row once when showing them selects the first row', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], classes: ['Item', 'Other'] }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    window.localStorage.setItem('aggregationPanelAutoLoadFirstRow', 'true');
    await renderBrowser();
    await click('Hide 3 Panels');
    // Opening another class and coming back leaves no row selected
    await click('Other');
    await waitFor(() => expect(getTableCounts()).toEqual([]));
    await click('Item');
    await waitFor(() => expect(getTableCounts()).toHaveLength(4));
    const requestedRows = recordPanelRequests();
    isHeldBack = path => path === 'functions/panel';

    await click('Show 3 Panels');
    // The data of the other rows is requested with a delay
    await new Promise(resolve => setTimeout(resolve, 500));

    expect(requestedRows).toEqual(['A', 'B', 'C']);
  });

  it('load data again that was still loading when the table was reloaded while they were hidden', async () => {
    await renderBrowser();
    isHeldBack = (path, data) => path === 'functions/panel' && data.object.objectId === 'idC';
    await runScript(getPanelHeader(2));
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    isHeldBack = () => false;

    await click('Hide 3 Panels');
    rows[2].count = 5;
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['0', '0', '5', '0']));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0', 'C: 5']));
  });

  it('ignore data that was requested before the table was reloaded', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    // Holds back the first request for the data of B
    isHeldBack = (path, data) => data?.object?.objectId === 'idB' && !heldResponses.length;
    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    rows[1].count = 5;
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['0', '5', '0', '0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));
    await click('A');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 5']));
  });

  it('ignore data that was requested before the table was reloaded while they were hidden', async () => {
    // Keeps the panel of A displayed when B is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser({ panelCount: 2, row: 'C' });
    // Holds back the first request for the data of A, which is sent when A is selected
    isHeldBack = (path, data) => data?.object?.objectId === 'idA' && !heldResponses.length;
    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('B');
    await waitFor(() => expect(getPanels()).toEqual(['', 'B: 0']));

    await click('Hide 2 Panels');
    rows[0].count = 5;
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['5', '0', '0', '0']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));
    await click('Show 2 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 5', 'B: 0']));
  });

  it('ignore data that arrives together with the result of a script that reloads the table', async () => {
    window.localStorage.setItem('reloadDataTableAfterScript', 'true');
    await renderBrowser({ panelCount: 2, row: 'C' });
    // Holds back the script and the first request for the data of B, to release them together
    isHeldBack = (path, data) =>
      path === 'functions/increment' ||
      (data?.object?.objectId === 'idB' && !heldResponses.length);
    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await runScript(getByText('B'));
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    heldResponses.forEach(release => release());

    await waitFor(() => expect(getTableCounts()).toEqual(['0', '1', '0', '0']));
    await click('A');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 1']));
  });

  it('ignore data that was prefetched before the table was reloaded', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 1 });
    // Holds back the request that prefetches D
    isHeldBack = (path, data) => data?.object?.objectId === 'idD' && !heldResponses.length;
    // Selecting one row after the other starts prefetching
    await click('B');
    await click('C');
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    rows[3].count = 5;
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['0', '0', '0', '5']));
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));
    await click('D');

    await waitFor(() => expect(getPanels()).toEqual(['D: 5']));
  });

  it('stop loading if the panel function fails for one of them', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBrowser({ panelCount: 2, row: 'C' });
    const { panel } = cloudFunctions;
    cloudFunctions.panel = row => {
      if (row.name === 'B') {
        throw new Parse.Error(Parse.Error.SCRIPT_FAILED, 'Failed.');
      }
      return panel(row);
    };

    await click('A');

    // The panel of B also shows the text below before its data is requested
    await waitFor(() => expect(consoleError).toHaveBeenCalled());
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'No object selected.']));
  });

  it('keep loading if a request fails that was sent before the table was reloaded', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    isHeldBack = (path, data) => data?.object?.objectId === 'idB';
    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    await click('Hide 2 Panels');
    rows[1].count = 5;
    await click('Refresh');
    await waitFor(() => expect(getTableCounts()).toEqual(['0', '5', '0', '0']));
    await click('Show 2 Panels');
    await waitFor(() => expect(heldResponses).toHaveLength(2));
    // Lets the first request fail
    heldResponses[0](Promise.reject(new Error('Failed.')));
    await new Promise(resolve => setTimeout(resolve, 100));

    // The panel of B is still loading
    expect(getPanels()).toEqual(['A: 0', '']);
    heldResponses[1]();
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 5']));
  });

  it('are cleared when another class is opened while they are hidden', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], classes: ['Item', 'Other'] }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser();

    await click('Hide 3 Panels');
    await click('Other');
    await waitFor(() => expect(getTableCounts()).toEqual([]));
    await click('Show 3 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['No object selected.']));
  });

  it('show the data of a row that is selected with the arrow keys', async () => {
    await renderBrowser({ panelCount: 1 });

    document.body.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 40, bubbles: true }));

    await waitFor(() => expect(getPanels()).toEqual(['B: 0']));
  });

  it('show the data of a row that is selected with the context menu', async () => {
    await renderBrowser({ panelCount: 2 });

    dispatchMouseEvent(getByText('C'), 'contextmenu');

    await waitFor(() => expect(getPanels()).toEqual(['C: 0', 'D: 0']));
  });

  it('show the new data of a row that is selected again', async () => {
    await renderBrowser({ panelCount: 1 });
    await click('B');
    await waitFor(() => expect(getPanels()).toEqual(['B: 0']));
    rows[0].count = 5;

    await click('A');

    await waitFor(() => expect(getPanels()).toEqual(['A: 5']));
  });

  it('show the new data of a row whose data arrived while another row was selected', async () => {
    await renderBrowser({ panelCount: 1 });
    isHeldBack = (path, data) => data?.object?.objectId === 'idB' && !heldResponses.length;
    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('C');
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));
    rows[1].count = 5;

    await click('B');

    await waitFor(() => expect(getPanels()).toEqual(['B: 5']));
  });

  it('show the new data of the selected row when they are shown again', async () => {
    await renderBrowser({ panelCount: 1 });
    await click('Hide Panel');
    rows[0].count = 5;

    await click('Show Panel');

    await waitFor(() => expect(getPanels()).toEqual(['A: 5']));
  });

  it('do not request data when a range of cells is selected', async () => {
    await renderBrowser({ panelCount: 1 });
    const requestedRows = recordPanelRequests();

    dispatchMouseEvent(getByText('B'), 'click', { shiftKey: true });
    await waitFor(() => expect(getPanels()).toEqual(['No object selected.']));
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(requestedRows).toEqual([]);
  });

  it('do not request data after the data browser was closed', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    const requestedRows = recordPanelRequests();

    await click('A');
    root.render(null);
    // The data of B would be requested with a delay
    await new Promise(resolve => setTimeout(resolve, 300));

    expect(requestedRows).toEqual(['A']);
  });

  it('request the data of each row once when a row is selected', async () => {
    await renderBrowser({ panelCount: 2 });
    const requestedRows = recordPanelRequests();

    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0', 'D: 0']));

    expect(requestedRows).toEqual(['C', 'D']);
  });

  it('request the data of the selected row once when a panel is added while it loads', async () => {
    await renderBrowser({ panelCount: 1 });
    const requestedRows = recordPanelRequests();
    isHeldBack = path => path === 'functions/panel';

    await runScript(getByText('A'));
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    await click('Add Panel');
    await waitFor(() => expect(requestedRows).toContain('B'));
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(requestedRows).toEqual(['A', 'B']);
  });

  it('do not request the data of rows that are not displayed anymore', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    const requestedRows = recordPanelRequests();

    await click('A');
    await click('C');
    // The data of B would be requested with a delay
    await new Promise(resolve => setTimeout(resolve, 300));

    expect(requestedRows).toEqual(['A']);
  });

  it('do not request the data of a row again that is selected again while it loads', async () => {
    await renderBrowser({ panelCount: 1 });
    const requestedRows = recordPanelRequests();
    isHeldBack = (path, data) => data?.object?.objectId === 'idB';
    await click('B');
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0']));
    await click('B');
    await new Promise(resolve => setTimeout(resolve, 100));
    heldResponses[0]();

    await waitFor(() => expect(getPanels()).toEqual(['B: 0']));
    expect(requestedRows).toEqual(['B', 'C']);
  });

  it('request the data of a displayed row once that would also be prefetched', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 2 });
    const requestedRows = recordPanelRequests();

    // Selecting one row after the other starts prefetching
    await click('B');
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0', 'D: 0']));
    await new Promise(resolve => setTimeout(resolve, 200));

    expect(requestedRows).toEqual(['C', 'D']);
  });

  it('prefetch the images of a row that is prefetched', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    jest.spyOn(window.DOMTokenList.prototype, 'supports').mockReturnValue(true);
    await renderBrowser({ panelCount: 1 });
    cloudFunctions.panel = ({ name }) => ({
      panel: { segments: [{ items: [{ type: 'image', url: `http://localhost/${name}.png` }] }] },
    });

    // Selecting one row after the other starts prefetching
    await click('B');
    await click('C');

    await waitFor(() =>
      expect(document.head.querySelector('link[href="http://localhost/D.png"]')).not.toBeNull()
    );
    expect(document.head.querySelector('link[href="http://localhost/C.png"]')).toBeNull();
  });

  it('do not request the data of a row again that is being prefetched', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 1 });
    const requestedRows = recordPanelRequests();
    isHeldBack = (path, data) => data?.object?.objectId === 'idD';
    // Selecting one row after the other starts prefetching
    await click('B');
    await click('C');
    await waitFor(() => expect(heldResponses).toHaveLength(1));

    await click('D');
    await new Promise(resolve => setTimeout(resolve, 100));
    heldResponses[0]();
    await waitFor(() => expect(getPanels()).toEqual(['D: 0']));

    expect(requestedRows).toEqual(['B', 'C', 'D']);
  });

  it('keep the first row selected that is loaded after another class was opened', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], classes: ['Item', 'Other'] }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    window.localStorage.setItem('aggregationPanelAutoLoadFirstRow', 'true');
    const heldGraphs = [];
    jest
      .spyOn(GraphPreferencesManager.prototype, 'getGraphs')
      .mockImplementation(() => new Promise(resolve => heldGraphs.push(() => resolve([]))));
    await renderBrowser({ panelCount: 1 });

    await click('Other');
    await waitFor(() => expect(getTableCounts()).toEqual([]));
    await click('Item');
    await waitFor(() => expect(getPanels()).toEqual(['A: 0']));
    // The graph settings arrive after the first row was selected
    heldGraphs.forEach(release => release());
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(getPanels()).toEqual(['A: 0']);
  });

  it.each([
    ['D', 'D', ['No object selected.'], ['D: 0']],
    ['C', 'D', ['C: 0', 'No object selected.'], ['D: 0']],
    ['C', 'B', ['C: 0', 'No object selected.'], ['B: 0', 'C: 0', 'D: 0']],
    ['C', 'Add Panel', ['C: 0', 'No object selected.'], ['C: 0', 'D: 0']],
  ])('load data again that failed after a click on %s with a click on %s', async (first, second, failed, loaded) => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    await renderBrowser();
    const { panel } = cloudFunctions;
    cloudFunctions.panel = row => {
      if (row.name === 'D') {
        throw new Parse.Error(Parse.Error.SCRIPT_FAILED, 'Failed.');
      }
      return panel(row);
    };
    await click(first);
    await new Promise(resolve => setTimeout(resolve, 200));
    expect(getPanels()).toEqual(failed);
    cloudFunctions.panel = panel;

    await click(second);

    await waitFor(() => expect(getPanels()).toEqual(loaded));
  });

  it('use prefetched data without requesting or prefetching it again', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 1 });
    const requestedRows = recordPanelRequests();

    // Selecting A, B and C one after the other prefetches D
    for (const name of ['B', 'C', 'D', 'A', 'B', 'C']) {
      await click(name);
      await waitFor(() => expect(getPanels()).toEqual([`${name}: 0`]));
      await new Promise(resolve => setTimeout(resolve, 50));
    }

    expect(requestedRows).toEqual(['B', 'C', 'D', 'A', 'B', 'C']);
  });

  it('do not request data when they are hidden', async () => {
    await renderBrowser({ panelCount: 1 });
    const requestedRows = recordPanelRequests();

    await click('Hide Panel');
    await new Promise(resolve => setTimeout(resolve, 100));

    expect(requestedRows).toEqual([]);
  });

  it('do not request data after they were hidden', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    const requestedRows = recordPanelRequests();

    await click('A');
    await click('Hide 2 Panels');
    // The data of B would be requested with a delay
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(requestedRows).toEqual(['A']);
    await click('Show 2 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0']));
    expect(requestedRows).toEqual(['A', 'B']);
  });

  it('request the data of a row that was selected while they were hidden when they are shown', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 2 });
    await click('Hide 2 Panels');
    const requestedRows = recordPanelRequests();

    // Selecting one row after the other would also start prefetching
    await click('B');
    await click('C');
    await new Promise(resolve => setTimeout(resolve, 300));
    expect(requestedRows).toEqual([]);
    await click('Show 2 Panels');

    await waitFor(() => expect(getPanels()).toEqual(['C: 0', 'D: 0']));
    expect(requestedRows).toEqual(['C', 'D']);
  });

  it('request data again that is older than the stale time', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchStale: 0.2 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 2 });
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['C: 0', 'D: 0']));

    rows.forEach(row => (row.count = 5));
    await new Promise(resolve => setTimeout(resolve, 250));
    // Other actions do not load the displayed data again
    checkRow(3);
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(getPanels()).toEqual(['C: 0', 'D: 0']);
    await click('A');

    await waitFor(() => expect(getPanels()).toEqual(['A: 5', 'B: 5']));
  });

  it.each([
    ['a panel is removed', [], () => click('Remove Panel')],
    ['a panel is added', ['D'], () => click('Add Panel')],
    ['a script runs on another object', ['B'], () => runScript(getPanelHeader(1))],
    ['another displayed row is selected', ['B'], () => click('B')],
  ])('keep data that is older than the stale time when %s', async (_, expected, action) => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchStale: 0.5 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    // Keeps the same rows displayed when another displayed row is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser();
    await new Promise(resolve => setTimeout(resolve, 600));
    const requestedRows = recordPanelRequests();

    await action();
    await new Promise(resolve => setTimeout(resolve, 400));

    expect(requestedRows).toEqual(expected);
  });

  it('request data that is older than the stale time when displayed rows are selected one after the other', async () => {
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchObjects: 1, prefetchStale: 0.5 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    // Keeps the same rows displayed when another displayed row is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser({ panelCount: 4 });
    await new Promise(resolve => setTimeout(resolve, 600));
    rows.forEach(row => (row.count = 5));

    await click('B');
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 5', 'C: 0', 'D: 0']));
    await click('C');
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 5', 'C: 5', 'D: 0']));
    // The new data of D is prefetched now, because the rows were selected one after the other
    await new Promise(resolve => setTimeout(resolve, 100));
    await click('D');

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 5', 'C: 5', 'D: 5']));
  });

  it('request data that is older than the stale time once if the panel function fails', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    const infoPanel = [{ ...appConfig.infoPanel[0], prefetchStale: 0.5 }];
    AJAX.get.mockResolvedValue({ apps: [{ ...appConfig, infoPanel }] });
    await renderBrowser({ panelCount: 2, row: 'B' });
    await click('D');
    await waitFor(() => expect(getPanels()).toEqual(['D: 0']));
    await new Promise(resolve => setTimeout(resolve, 600));
    const { panel } = cloudFunctions;
    cloudFunctions.panel = row => (row.name === 'B' ? {} : panel(row));
    const requestedRows = recordPanelRequests();

    await click('B');
    await waitFor(() => expect(getPanels()).toEqual(['No object selected.', 'C: 0']));
    await new Promise(resolve => setTimeout(resolve, 300));

    expect(requestedRows).toEqual(['B', 'C']);
  });

  it('keep a row selected if the data of another displayed row is malformed', async () => {
    jest.spyOn(console, 'error').mockImplementation(() => {});
    // Keeps the panel of A displayed when B is selected
    window.localStorage.setItem('aggregationPanelBatchNavigate', 'false');
    await renderBrowser({ panelCount: 2, row: 'C' });
    const { panel } = cloudFunctions;
    cloudFunctions.panel = row => (row.name === 'A' ? {} : panel(row));
    isHeldBack = (path, data) => data?.object?.objectId === 'idA';
    await click('A');
    await waitFor(() => expect(heldResponses.length).toBeGreaterThan(0));
    await click('B');

    heldResponses.forEach(release => release());
    await waitFor(() => expect(getPanels()).toEqual(['No object selected.', 'B: 0']));
    // Adds panels starting from the selected row
    await click('Add Panel');

    await waitFor(() => expect(getPanels()).toEqual(['B: 0', 'C: 0', 'D: 0']));
  });

  it('reload only the panel whose reload button is clicked', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    // Holds back the first two requests for the data of B
    isHeldBack = (path, data) => data?.object?.objectId === 'idB' && heldResponses.length < 2;
    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    // The reload button appears after 3 seconds of loading
    await new Promise(resolve => setTimeout(resolve, 3_000));
    rows[1].count = 5;
    const requestedRows = recordPanelRequests();
    dispatchMouseEvent(await waitFor(getReloadButton), 'click');
    await waitFor(() => expect(heldResponses).toHaveLength(2));

    // The panel of A keeps its data while the panel of B reloads
    expect(getPanels()).toEqual(['A: 0', '']);
    expect(requestedRows).toEqual(['B']);
    heldResponses[1]();
    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 5']));
    // The response to the first request is outdated
    heldResponses[0]();
    await new Promise(resolve => setTimeout(resolve, 100));
    expect(getPanels()).toEqual(['A: 0', 'B: 5']);
  }, 10_000);

  it('show an error note if reloading a panel fails that is not selected', async () => {
    await renderBrowser({ panelCount: 2, row: 'C' });
    isHeldBack = (path, data) => data?.object?.objectId === 'idB';
    await click('A');
    await waitFor(() => expect(heldResponses).toHaveLength(1));
    // The reload button appears after 3 seconds of loading
    await new Promise(resolve => setTimeout(resolve, 3_000));
    cloudFunctions.panel = () => {
      throw new Parse.Error(Parse.Error.SCRIPT_FAILED, 'Reload failed.');
    };
    dispatchMouseEvent(await waitFor(getReloadButton), 'click');

    await waitFor(() => getByText('Reload failed.'));
    expect(getPanels()).toEqual(['A: 0', 'No object selected.']);
  }, 10_000);
});

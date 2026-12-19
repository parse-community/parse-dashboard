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
      return { results: [schema] };
    case 'classes/Item': {
      const ids = data.where.objectId?.$in;
      const results = rows.filter(({ objectId }) => !ids || ids.includes(objectId));
      return data.count
        ? { results: [], count: results.length }
        : { results: results.map(row => ({ ...row })) };
    }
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

function getByText(text) {
  const element = [...document.body.querySelectorAll('*')].find(
    ({ childElementCount, textContent }) => childElementCount === 0 && textContent === text
  );
  if (!element) {
    throw new Error(`No element with the text "${text}"`);
  }
  return element;
}

function dispatchMouseEvent(element, type) {
  element.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10 })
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

// The text that each open info panel shows
function getPanels() {
  return [...container.querySelectorAll('.resizablePanel [tabindex="0"]')].map(
    panel => (panel.querySelector('.text-element') || panel).textContent
  );
}

// The values in the last column of the table
function getTableCounts() {
  return [...container.querySelectorAll('.tableRow')].map(row => row.lastChild.textContent);
}

// Renders the data browser and selects the first row
async function renderBrowser({ panelCount = 3 } = {}) {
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
  await click('A');
  await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'B: 0', 'C: 0'].slice(0, panelCount)));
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
    await waitFor(() => expect(getPanels()).toEqual(['D: 0']));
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
    cloudFunctions.panel = panel;

    await runScript(getByText('A'));

    await waitFor(() => getByText(note));
    expect(getPanels()).toEqual(['No object selected.']);
  });

  it('stay open if the panel function returns malformed data for one of them', async () => {
    await renderBrowser();
    cloudFunctions.panel = () => ({ message: 'Archived' });

    await runScript(getPanelHeader(1));

    await waitFor(() => expect(getPanels()).toEqual(['A: 0', 'No object selected.', 'C: 0']));
  });
});

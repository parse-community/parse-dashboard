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
import { click, dispatchMouseEvent, enterText, getByText, waitFor } from './domHelpers';

jest.mock('copy-to-clipboard', () => jest.fn());
// Dragging column headers is not tested here, and Jest can't load these ESM-only packages
jest.mock('react-dnd', () => ({
  DndProvider: ({ children }) => children,
  useDrag: () => [{}, () => {}],
  useDrop: () => [{}, () => {}],
}));
jest.mock('react-dnd-html5-backend', () => ({ HTML5Backend: {} }));

const copy = require('copy-to-clipboard');
const Browser = require('../../dashboard/Data/Browser/Browser.react').default;

const publicPermissions = () =>
  Object.fromEntries(
    ['get', 'find', 'count', 'create', 'update', 'delete', 'addField'].map(key => [key, { '*': true }])
  );

let container;
let root;
let app;
let appCount = 0;
// The schemas and the rows of the class Item on the server
let schemas;
let rows;
// The config on the server, and the app whose config was changed last
let config;
let changedAppId;
// Callbacks that release the rows that are held back, or null to hold back none
let heldResponses;
// Errors that are thrown in event listeners
let errors;

function handleError(event) {
  event.preventDefault();
  errors.push(event.error.message);
}

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  const appId = Parse.applicationId;
  // Every response arrives in a task of its own
  await new Promise(resolve => setTimeout(resolve));
  const [route, className] = path.split('/');
  // Queries for counts and for the settings of the dashboard are never held back
  if (route === 'classes' && schemas[className] && !data.count && heldResponses) {
    await new Promise(resolve => heldResponses.push(resolve));
  }
  if (route === 'functions') {
    return { result: 'Done' };
  }
  if (route === 'schemas') {
    if (method === 'GET') {
      return { results: Object.values(schemas) };
    }
    const { fields, classLevelPermissions } = schemas[className] || {
      fields: { objectId: { type: 'String' } },
      classLevelPermissions: publicPermissions(),
    };
    schemas[className] = {
      className,
      fields: { ...fields, ...data.fields },
      classLevelPermissions: data.classLevelPermissions || classLevelPermissions,
    };
    return schemas[className];
  }
  if (path === 'classes/Item') {
    return data.count ? { results: [], count: rows.length } : { results: rows };
  }
  if (route === 'classes') {
    return { results: [], count: 0 };
  }
  if (route === 'config') {
    if (method === 'PUT') {
      changedAppId = appId;
      config.params.list.push(...data.params.list.objects);
      config.masterKeyOnly.list = data.masterKeyOnly.list;
      return { result: true };
    }
    // Another app is opened while the config is fetched
    Parse.initialize('otherApp');
    return JSON.parse(JSON.stringify(config));
  }
  throw new Error(`Unexpected request ${method} ${path}`);
}

function getDialogField(selector) {
  const field = document.querySelector(`[data-modal] ${selector}`);
  if (!field) {
    throw new Error(`No field ${selector}`);
  }
  return field;
}

async function renderBrowser() {
  root.render(
    <MemoryRouter initialEntries={['/apps/App/browser/Item']}>
      <CurrentApp.Provider value={app}>
        <Routes>
          <Route path="/apps/:appId/browser/:className" element={<Browser />} />
        </Routes>
      </CurrentApp.Provider>
    </MemoryRouter>
  );
  await waitFor(() => getByText('A'));
  // The count and the permissions are loaded after the rows
  await waitFor(() => getByText('2 objects • Public Read and Write enabled'));
}

function pressKey(keyCode, options) {
  document.body.dispatchEvent(new KeyboardEvent('keydown', { keyCode, bubbles: true, ...options }));
}

async function openPermissions() {
  await click('Security');
  await click('Class Level Permissions');
  await waitFor(() => getByText('Edit Class Level Permissions'));
}

beforeEach(() => {
  schemas = {
    Item: {
      className: 'Item',
      fields: { objectId: { type: 'String' }, name: { type: 'String' }, count: { type: 'Number' } },
      classLevelPermissions: publicPermissions(),
    },
    Other: {
      className: 'Other',
      fields: { objectId: { type: 'String' } },
      classLevelPermissions: publicPermissions(),
    },
  };
  rows = [
    { objectId: 'idA', name: 'A', count: 1 },
    { objectId: 'idB', name: 'B', count: 2 },
  ];
  config = { params: { list: ['a'] }, masterKeyOnly: {} };
  heldResponses = null;
  errors = [];
  window.addEventListener('error', handleError);
  // The schema of an app is kept between tests, so that every test needs its own app
  const appConfig = {
    appName: 'App',
    appId: `browserApp${appCount++}`,
    masterKey: 'masterKey',
    serverURL: 'http://localhost/parse',
    supportedPushLocales: [],
    scripts: [{ title: 'Run', classes: ['Item'], cloudCodeFunction: 'run' }],
    serverInfo: {
      features: {
        schemas: {
          addField: true,
          removeField: true,
          addClass: true,
          removeClass: true,
          editClassLevelPermissions: true,
        },
      },
    },
  };
  app = new ParseApp(appConfig);
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  jest.spyOn(AJAX, 'get').mockResolvedValue({ apps: [appConfig] });
  jest.spyOn(AJAX, 'abortableGet').mockReturnValue({ promise: Promise.resolve({}) });
  window.fetch = jest.fn().mockResolvedValue({ headers: new Headers() });
  // jsdom does not implement scrolling and this observer
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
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
  window.removeEventListener('error', handleError);
  window.localStorage.clear();
  jest.restoreAllMocks();
});

describe('Data browser', () => {
  it('shows the class level permissions of a class that was just created', async () => {
    await renderBrowser();

    await click('Edit');
    await click('Add a class');
    enterText(await waitFor(() => getDialogField('input')), 'Created');
    await click('Create');

    await waitFor(() => getByText('0 objects • Public Read and Write enabled'));
    await openPermissions();
  });

  it('shows the class level permissions that were just changed', async () => {
    await renderBrowser();
    await openPermissions();

    await click('Add field');
    await click('Save CLP');
    await waitFor(() => expect(schemas.Item.classLevelPermissions.addField).toEqual({}));
    await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());

    // The menu is still open
    await click('Class Level Permissions');
    const checkbox = await waitFor(() => getByText('Add field').parentElement);
    expect(checkbox.querySelector('svg')).toBeNull();
  });

  it('clears the dialog to add a column when another one is added', async () => {
    await renderBrowser();
    await click('Edit');
    await click('Add a column');
    enterText(await waitFor(() => getDialogField('input')), 'created');
    await waitFor(() => expect(getDialogField('input').value).toBe('created'));

    await click('Add & continue');

    await waitFor(() => expect(schemas.Item.fields.created).toBeDefined());
    await waitFor(() => expect(getDialogField('input').value).toBe(''));
  });

  it('copies the selected range of cells after a right-click', async () => {
    await renderBrowser();
    await click('A');
    await click('1', { shiftKey: true });
    dispatchMouseEvent(getByText('A'), 'contextmenu');
    await waitFor(() => getByText('Set filter'));

    pressKey(67, { metaKey: true });

    expect(copy.mock.lastCall[0]).toBe('A\t1');
  });

  it('keeps the app and the master key setting of a config parameter when text of a cell is added to it', async () => {
    await renderBrowser();
    config.masterKeyOnly.list = true;

    await click('A');
    dispatchMouseEvent(getByText('A'), 'dblclick');
    await waitFor(() => expect(container.querySelector('textarea')).not.toBeNull());
    const editor = container.querySelector('textarea');
    editor.select();
    dispatchMouseEvent(editor, 'contextmenu', { altKey: true });
    dispatchMouseEvent(await waitFor(() => getByText('Add to config parameter...')), 'mouseover');
    await click('list');
    await click('Add Unique');

    await waitFor(() => getByText('Entry added to list'));
    expect(config).toEqual({ params: { list: ['a', 'A'] }, masterKeyOnly: { list: true } });
    expect(changedAppId).toBe(app.applicationId);
  });

  it.each(['Other', 'Refresh'])(
    'stays open if rows are refreshed after a script while the table loads after a click on %s',
    async text => {
      await renderBrowser();
      heldResponses = [];
      dispatchMouseEvent(getByText('A'), 'contextmenu');
      dispatchMouseEvent(await waitFor(() => getByText('Scripts')), 'mouseover');
      await click('Run');
      await waitFor(() => expect(heldResponses).toHaveLength(1));

      await click(text);
      await waitFor(() => expect(heldResponses).toHaveLength(2));
      // The refreshed row arrives first
      heldResponses[0]();
      await new Promise(resolve => setTimeout(resolve, 50));
      heldResponses[1]();

      const count = text === 'Other' ? 0 : 2;
      await waitFor(() => expect(container.querySelectorAll('.tableRow')).toHaveLength(count));
      expect(getByText(`${count} objects • Public Read and Write enabled`)).toBeDefined();
      expect(errors).toEqual([]);
    }
  );

  describe.each([
    ['the table loads', () => (heldResponses = [])],
    ['the row is gone after a refresh', () => (rows = [])],
  ])('if a key is pressed while %s', (_, setup) => {
    it.each([
      ['arrow up', 38, {}],
      ['arrow down', 40, {}],
      ['space', 32, {}],
      ['copy', 67, { metaKey: true }],
    ])('ignores the key %s', async (key, keyCode, options) => {
      await renderBrowser();
      await click('A');
      if (key === 'copy') {
        await click('2', { shiftKey: true });
      }
      copy.mockClear();
      setup();

      await click('Refresh');
      await waitFor(() => expect(container.querySelectorAll('.tableRow')).toHaveLength(0));
      await new Promise(resolve => setTimeout(resolve, 50));
      pressKey(keyCode, options);

      expect(errors).toEqual([]);
      expect(copy).toHaveBeenCalledTimes(0);
    });
  });
});

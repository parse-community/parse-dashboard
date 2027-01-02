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
import { BrowserRouter, MemoryRouter, Outlet, Route, Routes, useLocation, useNavigate, useParams } from 'react-router';
import Parse from 'parse';
import * as AJAX from '../AJAX';
import ParseApp from '../ParseApp';
import { ActionTypes } from '../stores/SchemaStore';
import * as StateManager from '../stores/StateManager';
import { getStore } from '../stores/StoreManager';
import { CurrentApp } from '../../context/currentApp';
import { click, clickLast, dispatchMouseEvent, enterText, getByText, waitFor } from './domHelpers';

jest.mock('copy-to-clipboard', () => jest.fn());
// Dragging column headers is not tested here, and Jest can't load these ESM-only packages
jest.mock('react-dnd', () => ({
  DndProvider: ({ children }) => children,
  useDrag: () => [{}, () => {}],
  useDrop: () => [{}, () => {}],
}));
jest.mock('react-dnd-html5-backend', () => ({ HTML5Backend: {} }));
// jsdom does not implement the canvas that a graph is drawn on
jest.mock('react-chartjs-2', () => ({
  Bar: () => null,
  Line: () => null,
  Pie: () => null,
  Doughnut: () => null,
  Scatter: () => null,
  Radar: () => null,
}));
// The test setup only reads class names that come right before a `{`, which these don't
jest.mock('../../components/ScrollHint/ScrollHint.scss', () => ({ scrollHint: 'scrollHint', active: 'active' }));
// jsdom does not implement innerText, with which the text of a clicked suggestion is read
Object.defineProperty(window.HTMLElement.prototype, 'innerText', {
  get() {
    return this.textContent;
  },
});

const copy = require('copy-to-clipboard');
const Browser = require('../../dashboard/Data/Browser/Browser.react').default;
const { BROWSER_LAST_LOCATION } = require('../../dashboard/Data/Browser/Browser.react');
const BrowserTable = require('../../dashboard/Data/Browser/BrowserTable.react').default;
const rootOptions = require('../../dashboard/rootOptions').default;
const ColumnPreferences = require('../ColumnPreferences');
const ClassPreferences = require('../ClassPreferences');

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
// The IDs of the rows of the class Item in a relation, by the ID of the object with the relation and the field
let relations;
let otherRows;
// Whether the server rejects queries for the class Other
let isRejected;
// The config on the server, and the app whose config was changed last
let config;
let changedAppId;
// The changes of rows that were sent to the server
let savedRows;
// The number of rows that the server created
let createdCount;
// The name of the rows that the server refuses to create as duplicates, or null to create every row
let duplicateName;
const duplicateError = 'A duplicate value was provided.';
// Callbacks that release the rows that are held back, or an error instead of them, or null to hold back none
let heldResponses;
// Callbacks that release the counts that are held back and name their app, or null to hold back none, and the error
// of counts
let heldCounts;
let countError;
const serverError = new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Server error.');
// Callbacks that release the schemas that are held back, or null to hold back none
let heldSchemas;
// Callbacks that release the settings of the dashboard that are held back, or null to hold back none
let heldSettings;
// A second app, and the schemas on its server, where every class has one row
let secondApp;
let secondSchemas;
// The function that opens a URL of an app, and the path that is open
let navigate;
let pathname;
// Errors that are thrown in event listeners
let errors;
// The error of the server when a schema is changed, or null if it is changed
let schemaError;
const readOnlyError = 'read-only masterKey isn\'t allowed to update a schema.';
// What is shown in place of a row count while the rows are counted, and if they can't be counted
const counting = '...';
const uncounted = '?';
// The callbacks of the intersection observers
let observers;

function handleError(event) {
  event.preventDefault();
  errors.push(event.error.message);
}

// The error of the server for the batches in which objects are exported
let exportError;
// Whether the last batch of an export was answered
let isExportLoaded;

// The rows of the class Item that match an ID or a list of IDs, a relation and conditions like
// `{ count: { $gt: 1 } }` at any level of the query, also the rows after an ID by which objects are exported in batches
function getMatchingRows(where) {
  const json = JSON.stringify(where);
  const limit = json.match(/"count":\{"\$gt":(\d+)\}/)?.[1];
  const maximum = json.match(/"count":\{"\$lt":(\d+)\}/)?.[1];
  const [, owner, key] = json.match(/"\$relatedTo":\{"object":\{[^}]*"objectId":"(\w+)"\},"key":"(\w+)"\}/) ?? [];
  return rows.filter(
    ({ objectId, count }) =>
      (typeof where.objectId !== 'string' || objectId === where.objectId) &&
      (!where.objectId?.$in || where.objectId.$in.includes(objectId)) &&
      (typeof where.objectId?.$gt !== 'string' || objectId > where.objectId.$gt) &&
      (!limit || count > Number(limit)) &&
      (!maximum || count < Number(maximum)) &&
      (!owner || relations[`${owner}.${key}`].includes(objectId))
  );
}

// The answers of the server for a row of the class Item that is created or deleted, as they are in a batch
function createRow(row) {
  if (row.name === duplicateName) {
    return { error: { code: Parse.Error.DUPLICATE_VALUE, error: duplicateError } };
  }
  const objectId = `new${++createdCount}`;
  rows.push({ ...row, objectId });
  return { success: { objectId, createdAt: new Date().toISOString() } };
}

function deleteRow(path) {
  rows = rows.filter(({ objectId }) => !path.endsWith(`/${objectId}`));
  return { success: {} };
}

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  const appId = Parse.applicationId;
  // Every response arrives in a task of its own
  await new Promise(resolve => setTimeout(resolve));
  const [route, className] = path.split('/');
  const isSecondApp = appId === secondApp.applicationId;
  if (route === 'schemas' && method === 'GET') {
    // The server answers with the schemas that it has when the request arrives
    const results = Object.values(isSecondApp ? secondSchemas : schemas);
    if (heldSchemas) {
      await new Promise(resolve => heldSchemas.push(resolve));
    }
    return { results };
  }
  // Queries for counts and for the settings of the dashboard are not held back with the rows
  if (route === 'classes' && method === 'GET' && data.count) {
    if (heldCounts) {
      await new Promise(resolve => heldCounts.push(Object.assign(resolve, { isSecondApp })));
    }
    if (countError) {
      throw countError;
    }
  }
  if (isSecondApp) {
    if (route === 'classes' && method === 'GET') {
      const results = secondSchemas[className] ? [{ objectId: 'idZ', name: 'Z' }] : [];
      return data.count ? { results: [], count: results.length } : { results };
    }
    if (route === 'config' && method === 'GET') {
      return { params: { secondList: ['z'] }, masterKeyOnly: {} };
    }
    throw new Error(`Unexpected request ${method} ${path} to the second app`);
  }
  if (route === 'classes' && schemas[className] && !data.count && heldResponses) {
    const error = await new Promise(resolve => heldResponses.push(resolve));
    if (error) {
      throw error;
    }
  }
  if (route === 'classes' && method === 'PUT') {
    savedRows.push({ [path.split('/')[2]]: data });
    return { updatedAt: new Date().toISOString() };
  }
  if (route === 'batch') {
    return data.requests.map(batched => {
      if (!batched.path.includes('/classes/Item') || !['POST', 'DELETE'].includes(batched.method)) {
        throw new Error(`Unexpected request ${batched.method} ${batched.path} in a batch`);
      }
      return batched.method === 'DELETE' ? deleteRow(batched.path) : createRow(batched.body);
    });
  }
  if (path === 'classes/Item' && method === 'POST') {
    const { success, error } = createRow(data);
    if (error) {
      throw new Parse.Error(error.code, error.error);
    }
    return success;
  }
  if (route === 'aggregate' && data.distinct) {
    // Parse Server returns the distinct values without null, and pointers as JSON
    const values = rows.map(row => row[data.distinct]).filter(value => value != null);
    const keys = values.map(value => JSON.stringify(value));
    return { results: values.filter((_, i) => keys.indexOf(keys[i]) === i) };
  }
  if (route === 'functions') {
    return { result: 'Done' };
  }
  if (route === 'schemas') {
    if (schemaError) {
      throw new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, schemaError);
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
    if (exportError && data.order === 'objectId') {
      throw exportError;
    }
    const results = getMatchingRows(data.where);
    // The batches of an export are limited like on Parse Server
    const end = data.order === 'objectId' ? (data.skip ?? 0) + data.limit : undefined;
    const batch = results.slice(data.skip ?? 0, end);
    if (data.order === 'objectId' && batch.length < data.limit) {
      isExportLoaded = true;
    }
    return data.count ? { results: [], count: results.length } : { results: batch };
  }
  if (path === 'classes/Other') {
    if (isRejected && !data.count) {
      throw new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Server error.');
    }
    const ids = data.where.objectId?.$in;
    const results = otherRows.filter(({ objectId }) => !ids || ids.includes(objectId));
    return data.count
      ? { results: [], count: results.length }
      : { results: data.where.$relatedTo ? [] : results.slice(0, data.limit ?? 100) };
  }
  if (path === 'classes/DashboardConfig' && heldSettings) {
    await new Promise(resolve => heldSettings.push(resolve));
  }
  if (route === 'classes') {
    return data.count ? { results: [], count: 0 } : { results: [] };
  }
  if (route === 'config') {
    if (method === 'PUT') {
      changedAppId = appId;
      config.params.list.push(...data.params.list.objects);
      config.masterKeyOnly.list = data.masterKeyOnly.list;
      return { result: true };
    }
    // Another app is opened while the config is fetched
    Parse.initialize('unknownApp');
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

function showBrowser({ Router = MemoryRouter, path = '/apps/App/browser/Item' } = {}) {
  root.render(
    <Router initialEntries={[path]}>
      <CurrentApp.Provider value={app}>
        <Routes>
          <Route path="/apps/:appId/browser/:className/:entityId/:relationName" element={<Browser />} />
          <Route path="/apps/:appId/browser/:className" element={<Browser />} />
          <Route path="/apps/:appId/browser" element={<Browser />} />
        </Routes>
      </CurrentApp.Provider>
    </Router>
  );
}

// Provides the app that the URL names, like the dashboard does
function AppOfUrl() {
  navigate = useNavigate();
  pathname = useLocation().pathname;
  const current = useParams().appId === 'App' ? app : secondApp;
  current.setParseKeys();
  return (
    <CurrentApp.Provider value={current}>
      <Outlet />
    </CurrentApp.Provider>
  );
}

function showBrowserOfApps(path) {
  root.render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/apps/:appId" element={<AppOfUrl />}>
          <Route path="browser/:className" element={<Browser />} />
          <Route path="browser" element={<Browser />} />
          <Route path="config" element={<div>Config</div>} />
        </Route>
      </Routes>
    </MemoryRouter>
  );
}

async function renderBrowser(options) {
  showBrowser(options);
  await waitFor(() => getByText(rows[0].name));
  // The count and the permissions are loaded after the rows
  await waitFor(() => getByText(`${rows.length} objects • Public Read and Write enabled`));
}

// Loads the schema of the app like other pages of the dashboard do
const loadSchema = () => getStore('Schema').dispatch(ActionTypes.FETCH, {}, app);

// Lets the schema of an app be fetched again, as it is after a minute
function expireSchema(expiredApp) {
  const schema = StateManager.getAppState('Schema', expiredApp);
  StateManager.setAppState('Schema', expiredApp, schema.set('lastFetch', new Date(0)));
}

// The name of a class in the sidebar, followed by its row count
const getSidebarEntry = name => document.querySelector(`a[title="${name}"]`).parentElement.textContent;

// Ticks the row with the name
function selectRow(name) {
  const row = [...container.querySelectorAll('.tableRow')].find(
    element => element.textContent.match(/[ABC]/)?.[0] === name
  );
  dispatchMouseEvent(row.querySelector('input[type="checkbox"]'), 'click');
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
  otherRows = [];
  relations = {};
  isRejected = false;
  savedRows = [];
  createdCount = 0;
  duplicateName = null;
  heldResponses = null;
  heldCounts = null;
  countError = null;
  heldSchemas = null;
  heldSettings = null;
  secondSchemas = {
    Item: {
      className: 'Item',
      fields: { objectId: { type: 'String' }, name: { type: 'String' } },
      classLevelPermissions: { ...publicPermissions(), create: {}, update: {}, delete: {} },
    },
    Extra: {
      className: 'Extra',
      fields: { objectId: { type: 'String' }, name: { type: 'String' } },
      classLevelPermissions: publicPermissions(),
    },
  };
  exportError = null;
  isExportLoaded = false;
  errors = [];
  schemaError = null;
  observers = [];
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
  secondApp = new ParseApp({ ...appConfig, appName: 'SecondApp', appId: `secondApp${appCount}` });
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  jest.spyOn(AJAX, 'get').mockResolvedValue({ apps: [appConfig] });
  jest.spyOn(AJAX, 'abortableGet').mockReturnValue({ promise: Promise.resolve({}) });
  window.fetch = jest.fn().mockResolvedValue({ headers: new Headers() });
  // jsdom does not implement scrolling and this observer
  window.IntersectionObserver = class {
    constructor(callback) {
      observers.push(callback);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  // React warns about the legacy lifecycle methods of these components
  jest.spyOn(console, 'warn').mockImplementation(() => {});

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

  it('shows the class level permissions with a user field that does not exist anymore', async () => {
    schemas.Item.classLevelPermissions.readUserFields = ['owner'];
    await renderBrowser();

    await openPermissions();

    expect(getByText('field not found').previousSibling.textContent).toBe('owner');
  });

  it('shows the error if the class level permissions can not be saved', async () => {
    await renderBrowser();
    await openPermissions();
    schemaError = readOnlyError;

    await click('Add field');
    await click('Save CLP');

    await waitFor(() => getByText(schemaError));
    expect(getByText('Edit Class Level Permissions')).toBeDefined();
  });

  describe('the protected fields', () => {
    async function openProtectedFields() {
      await click('Security');
      await click('Protected Fields');
      await waitFor(() => getByText('Edit Protected Fields'));
    }

    // The options of the open picker of fields
    function getOptions() {
      return [...document.querySelectorAll('.option')];
    }

    function getOption(field) {
      const option = getOptions().find(({ firstChild }) => firstChild.textContent === field);
      if (!option) {
        throw new Error(`No option ${field}`);
      }
      return option;
    }

    // The fields shown as protected
    function getChips() {
      return [...document.querySelectorAll('.chip .content')].map(({ textContent }) => textContent);
    }

    beforeEach(() => {
      schemas.Item.fields.author = { type: 'Pointer', targetClass: '_User' };
      schemas.Item.classLevelPermissions.protectedFields = { '*': [] };
      schemas.Other.fields.secret = { type: 'String' };
      schemas.Other.fields.owner = { type: 'Pointer', targetClass: '_User' };
    });

    it('lists only the fields of the class', async () => {
      await renderBrowser();
      await openProtectedFields();

      await click('All fields allowed. Click to protect.');

      await waitFor(() => getOption('name'));
      expect(getOptions().map(({ firstChild }) => firstChild.textContent)).toEqual([
        'name',
        'count',
        'author',
      ]);
    });

    it.each([
      ['Class Level Permissions', ['role:', 'author']],
      ['Protected Fields', ['authenticated', 'role:', 'userField:author']],
    ])('suggests only the user fields of the class in the dialog %s', async (dialog, suggestions) => {
      await renderBrowser();
      await click('Security');
      await click(dialog);

      const input = await waitFor(() => getByText(`Edit ${dialog}`) && document.querySelector('input[role="combobox"]'));
      input.focus();

      await waitFor(() => expect(document.querySelectorAll('.suggestions li').length).toBeGreaterThan(0));
      expect([...document.querySelectorAll('.suggestions li')].map(({ textContent }) => textContent)).toEqual(
        suggestions
      );
    });

    // Opens the dialog and clicks a suggestion of its field to add a row, and returns that field
    async function clickSuggestion(dialog, text) {
      await click('Security');
      await click(dialog);
      const input = await waitFor(() => getByText(`Edit ${dialog}`) && document.querySelector('input[role="combobox"]'));
      input.focus();
      const suggestion = await waitFor(() => {
        const item = [...document.querySelectorAll('.suggestions li')].find(({ textContent }) => textContent === text);
        if (!item) {
          throw new Error(`No suggestion ${text}`);
        }
        return item;
      });
      dispatchMouseEvent(suggestion, 'mousedown');
      dispatchMouseEvent(suggestion, 'click');
      return input;
    }

    const userFieldHint = 'Only users pointed to by this field';

    it.each([
      ['Class Level Permissions', 'author', userFieldHint, 'Save CLP', permissions => permissions.get.pointerFields, ['author']],
      ['Protected Fields', 'userField:author', userFieldHint, 'Save', permissions => permissions.protectedFields['userField:author'], []],
      ['Protected Fields', 'authenticated', 'Applies to any logged user', 'Save', permissions => permissions.protectedFields.authenticated, []],
    ])(
      'adds a row in the dialog %s when the suggestion %s is clicked',
      async (dialog, suggestion, hint, save, getSaved, saved) => {
        await renderBrowser();

        const input = await clickSuggestion(dialog, suggestion);

        await waitFor(() => getByText(hint));
        expect(input.value).toBe('');
        await click(save);
        await waitFor(() => expect(getSaved(schemas.Item.classLevelPermissions)).toEqual(saved));
      }
    );

    it.each(['Class Level Permissions', 'Protected Fields'])(
      'only completes the text for the suggested prefix that is clicked in the dialog %s',
      async dialog => {
        await renderBrowser();

        const input = await clickSuggestion(dialog, 'role:');

        await waitFor(() => expect(input.value).toBe('role:'));
        // A role without a name is not looked up
        const { calls } = Parse.CoreManager.getRESTController().request.mock;
        expect(calls.filter(([, path]) => path === 'classes/_Role')).toEqual([]);
      }
    );

    describe('a user field that has a row in the dialog Class Level Permissions', () => {
      let input;

      beforeEach(async () => {
        schemas.Item.classLevelPermissions.get.pointerFields = ['author'];
        await renderBrowser();
        await openPermissions();
        input = document.querySelector('input[role="combobox"]');
        input.focus();
        await waitFor(() => expect(document.querySelectorAll('.suggestions li').length).toBeGreaterThan(0));
      });

      it('is not suggested again', () => {
        expect([...document.querySelectorAll('.suggestions li')].map(({ textContent }) => textContent)).toEqual([
          'role:',
        ]);
      });

      it('is not added again when it is entered', async () => {
        enterText(input, 'author');
        await waitFor(() => expect(input.value).toBe('author'));
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));

        await waitFor(() => getByText('You already have a row for this object'));
        expect([...document.querySelectorAll('p')].filter(({ textContent }) => textContent === userFieldHint)).toHaveLength(1);
      });
    });

    it('shows the error if the fields can not be saved, and keeps the saved fields', async () => {
      await renderBrowser();
      await openProtectedFields();
      schemaError = readOnlyError;

      await click('All fields allowed. Click to protect.');
      dispatchMouseEvent(await waitFor(() => getOption('name')), 'click');
      await click('Save');

      await waitFor(() => getByText(schemaError));
      expect(getByText('Edit Protected Fields')).toBeDefined();
      await click('Cancel');
      await openProtectedFields();
      expect(getByText('All fields allowed. Click to protect.')).toBeDefined();
    });

    it('shows a protected field that does not exist anymore, so that it can be removed', async () => {
      schemas.Item.classLevelPermissions.protectedFields = { '*': ['gone'] };
      await renderBrowser();
      await openProtectedFields();
      await waitFor(() => expect(getChips()).toEqual(['gone']));

      await click('gone');
      dispatchMouseEvent(await waitFor(() => getOption('name')), 'click');
      await waitFor(() => expect(getChips()).toEqual(['gone', 'name']));
      dispatchMouseEvent(getByText('gone').nextSibling, 'click');
      await waitFor(() => expect(getChips()).toEqual(['name']));
      await click('Save');

      await waitFor(() => expect(schemas.Item.classLevelPermissions.protectedFields).toEqual({ '*': ['name'] }));
    });

    it('links to the docs of protected fields', async () => {
      await renderBrowser();
      await openProtectedFields();

      expect(getByText('Learn more about protected fields').href).toBe(
        'https://docs.parseplatform.org/defined-schema/guide/#clp-protected-fields-parameter'
      );
    });
  });

  it.each(['Class Level Permissions', 'Protected Fields'])(
    'shows a hint to scroll and hides the suggestions in the dialog %s while the field to add a row is out of view',
    async dialog => {
      await renderBrowser();
      const count = observers.length;
      await click('Security');
      await click(dialog);
      await waitFor(() => getByText(`Edit ${dialog}`));
      const [notify] = observers.slice(count);
      document.querySelector('input[role="combobox"]').focus();
      await waitFor(() => expect(document.querySelector('.suggestions')).not.toBeNull());

      notify([{ intersectionRatio: 0 }]);
      await waitFor(() => expect(document.querySelector('.scrollHint.active')).not.toBeNull());
      expect(document.querySelector('.suggestions')).toBeNull();
      notify([{ intersectionRatio: 1 }]);
      await waitFor(() => expect(document.querySelector('.scrollHint.active')).toBeNull());
      expect(document.querySelector('.suggestions')).not.toBeNull();
    }
  );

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

  describe('the unique values of a pointer field', () => {
    function showUniqueValues(targetClass) {
      schemas.Item.fields.owner = { type: 'Pointer', targetClass };
      rows.forEach(row => (row.owner = { __type: 'Pointer', className: targetClass, objectId: 'owner1' }));
      const filters = JSON.stringify([{ field: 'owner', constraint: 'unique' }]);
      window.history.pushState(null, '', `/apps/App/browser/Item?filters=${encodeURIComponent(filters)}`);
      showBrowser({ Router: BrowserRouter });
    }

    // The item of the open context menu
    function getMenuItem(text) {
      const item = [...document.querySelectorAll('.menu li')].find(li => li.textContent === text);
      if (!item) {
        throw new Error(`No menu item ${text}`);
      }
      return item;
    }

    it.each([
      ['_User', 'objectId'],
      ['_User', 'username'],
      ['Other', 'objectId'],
      ['Other', 'name'],
    ])('are shown for a pointer to %s with the pointer key %s', async (targetClass, pointerKey) => {
      ColumnPreferences.setPointerDefaultKey(app.applicationId, targetClass, pointerKey);

      showUniqueValues(targetClass);

      await waitFor(() => getByText('owner1'));
      expect(errors).toEqual([]);
    });

    it('can be copied', async () => {
      showUniqueValues('Other');
      dispatchMouseEvent((await waitFor(() => getByText('owner1'))).closest('.cell'), 'click');

      pressKey(67, { metaKey: true });

      expect(copy.mock.lastCall[0]).toBe('owner1');
    });

    it('lead to their related records', async () => {
      showUniqueValues('Other');
      dispatchMouseEvent(await waitFor(() => getByText('owner1')), 'contextmenu');
      dispatchMouseEvent(await waitFor(() => getMenuItem('Related records')), 'mouseover');
      dispatchMouseEvent(await waitFor(() => getMenuItem('Item')), 'mouseover');

      dispatchMouseEvent(await waitFor(() => getMenuItem('owner')), 'click');

      const pointer = { __type: 'Pointer', className: 'Other', objectId: 'owner1' };
      await waitFor(() =>
        expect(new URLSearchParams(window.location.search).get('filters')).toBe(
          JSON.stringify([{ field: 'owner', constraint: 'eq', compareTo: pointer }])
        )
      );
      expect(errors).toEqual([]);
    });
  });

  describe('the pointers in an array', () => {
    const pointer = objectId => ({ __type: 'Pointer', className: 'Other', objectId });
    // The page and the filters of the object other2
    const target = ['/apps/App/browser/Other', [{ field: 'objectId', constraint: 'eq', compareTo: 'other2' }]];

    function showArray(array) {
      schemas.Item.fields.list = { type: 'Array' };
      rows[0].list = array;
      window.history.pushState(null, '', '/apps/App/browser/Item');
      return renderBrowser({ Router: BrowserRouter });
    }

    // The arrow of the pill of the object
    const getArrow = objectId => getByText(objectId).nextElementSibling;

    // The page and the filters of the URL
    function getPage(url) {
      const { pathname, searchParams } = new URL(url, window.location.origin);
      return [pathname, JSON.parse(searchParams.get('filters'))];
    }

    it.each([
      [[pointer('other1'), pointer('other2')]],
      [['text', pointer('other2')]],
      [[pointer('other2'), 'text']],
    ])('lead to their object in the array %j', async array => {
      await showArray(array);

      dispatchMouseEvent(getArrow('other2'), 'click');

      await waitFor(() => expect(getPage(window.location.href)).toEqual(target));
      expect(errors).toEqual([]);
    });

    it('lead to their object in a new tab after a click with the command key', async () => {
      const open = jest.spyOn(window, 'open').mockImplementation(() => null);
      await showArray([pointer('other1'), pointer('other2')]);
      const page = window.location.href;

      dispatchMouseEvent(getArrow('other2'), 'click', { metaKey: true });

      expect(open).toHaveBeenCalledTimes(1);
      expect([...getPage(open.mock.lastCall[0]), open.mock.lastCall[1]]).toEqual([...target, '_blank']);
      expect(window.location.href).toBe(page);
    });

    it('close an open menu after a click with the command key', async () => {
      jest.spyOn(window, 'open').mockImplementation(() => null);
      await showArray([pointer('other1'), pointer('other2')]);
      await click('Security');
      await waitFor(() => getByText('Class Level Permissions'));
      // The menu closes on a click outside of it from the next task on
      await new Promise(resolve => setTimeout(resolve));

      dispatchMouseEvent(getArrow('other2'), 'click', { metaKey: true });

      await waitFor(() => expect(() => getByText('Class Level Permissions')).toThrow());
    });

    it('are shown with the other values of the array', async () => {
      await showArray(['text', pointer('other1'), null, { key: 'value' }]);

      const cell = getByText('other1').closest('.cell');
      expect([...cell.querySelectorAll('li')].map(item => item.textContent)).toEqual([
        '"text"',
        'other1',
        'null',
        '{"key":"value"}',
      ]);
    });

    it('are copied as the JSON of the array', async () => {
      const array = [pointer('other1'), 'text'];
      await showArray(array);
      dispatchMouseEvent(getByText('other1').closest('.cell'), 'click');

      pressKey(67, { metaKey: true });

      expect(copy.mock.lastCall[0]).toBe(JSON.stringify(array));
    });

    it.each(['text', 1.5, { key: 'value' }])('are not looked for in the value %j that is not an array', async value => {
      await showArray(value);

      getByText(JSON.stringify(value));
      expect(errors).toEqual([]);
    });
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

  describe('the object picker', () => {
    // Opens the dialog to pick objects for the column in the row with the text
    async function openPicker(column, type) {
      schemas.Item.fields[column] = { type, targetClass: 'Other' };
      await renderBrowser();
      dispatchMouseEvent(getByText('A'), 'contextmenu');
      await click('Edit row');
      await click(`Select ${column}`);
      await waitFor(() => getByText(`Save ${type}`));
    }

    it('shows an error if the objects can not be loaded', async () => {
      isRejected = true;

      await openPicker('other', 'Pointer');

      await waitFor(() => getByText('Server error.'));
    });

    it('adds more than 100 objects to a relation', async () => {
      window.localStorage.setItem('browserLimit', '200');
      otherRows = Array.from({ length: 150 }, (_, i) => ({ objectId: `other${i}` }));
      await openPicker('others', 'Relation');
      await waitFor(() => getByText('other149'));

      const tables = document.querySelectorAll('#browser-table');
      dispatchMouseEvent(tables[tables.length - 1].querySelector('input[type="checkbox"]'), 'click');
      await waitFor(() => expect(document.querySelectorAll('[data-modal] .tableRow input:checked')).toHaveLength(150));
      await click('Save Relation');
      await waitFor(() => expect(savedRows).not.toEqual([]));

      expect(savedRows[0].idA.others.objects).toHaveLength(150);
    });
  });

  describe('the objects of a relation', () => {
    const getNames = () => [...container.querySelectorAll('.tableRow')].map(row => row.textContent.match(/[ABC]/)[0]);

    beforeEach(() => {
      schemas.Other.fields.items = { type: 'Relation', targetClass: 'Item' };
      otherRows = [{ objectId: 'other1', items: { __type: 'Relation', className: 'Item' } }];
      rows.push({ objectId: 'idC', name: 'C', count: 3 });
      relations['other1.items'] = ['idA', 'idB', 'idC'];
    });

    // Clicks the arrow of the cell with the text in the row with the name
    function clickArrow(text, name) {
      const row = [...container.querySelectorAll('.tableRow')].find(
        element => !name || element.textContent.match(/[ABC]/)?.[0] === name
      );
      const cell = [...row.querySelectorAll('*')].find(element => element.textContent === text);
      dispatchMouseEvent(cell.parentElement.querySelector('a'), 'click');
    }

    const getUrl = () => window.location.pathname + window.location.search;

    // Opens the relation with a filter in the URL
    function showRelation({ filter, Router } = {}) {
      const query = filter ? `?filters=${encodeURIComponent(JSON.stringify([filter]))}` : '';
      const path = `/apps/App/browser/Other/other1/items${query}`;
      window.history.pushState(null, '', path);
      showBrowser({ Router, path });
    }

    // Sets a filter in the menu of a cell, which is loaded when it is set and when the URL changes
    async function setMinimum(count) {
      dispatchMouseEvent(getByText(`${count}`), 'contextmenu');
      dispatchMouseEvent(await waitFor(() => getByText('Set filter')), 'mouseover');
      await click(`count greater than ${count}`);
      if (heldResponses) {
        await waitFor(() => expect(heldResponses).toHaveLength(2));
      }
    }

    // Releases a response that is held back as soon as it was requested
    async function release(index) {
      await waitFor(() => expect(heldResponses.length).toBeGreaterThan(index));
      heldResponses[index]();
    }

    it.each([
      ['with', { class: 'Item' }],
      ['without', {}],
    ])('are filtered and counted if the URL has a filter %s a class', async (_, filter) => {
      showRelation({ filter: { ...filter, field: 'count', constraint: 'gt', compareTo: 1 } });

      await waitFor(() => getByText('2 objects'));

      expect(getNames()).toEqual(['B', 'C']);
    });

    it('are filtered and counted if a filter is set in the menu of a cell', async () => {
      showRelation();
      await waitFor(() => getByText('3 objects'));

      await setMinimum(2);

      await waitFor(() => getByText('1 object'));
      expect(getNames()).toEqual(['C']);
    });

    it('are counted by their unique values', async () => {
      rows[2].count = 2;
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'unique' } });

      await waitFor(() => getByText('2 objects'));
    });

    it.each([
      ['with objects', undefined],
      ['with an error', new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Server error.')],
    ])('are all listed if a filter is removed with the back button before its response %s arrives', async (_, error) => {
      showRelation({ Router: BrowserRouter });
      await waitFor(() => getByText('3 objects'));
      heldResponses = [];
      await setMinimum(2);
      const filtered = heldResponses;
      heldResponses = null;

      window.history.back();
      await waitFor(() => getByText('3 objects'));
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
      filtered.forEach(release => release(error));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getNames()).toEqual(['A', 'B', 'C']);
    });

    it('are listed from the first page if a filter is set on another page', async () => {
      window.localStorage.setItem('browserLimit', '2');
      showRelation();
      await waitFor(() => getByText('3 objects'));
      await click('⮕');
      await waitFor(() => expect(getNames()).toEqual(['C']));
      heldResponses = [];
      dispatchMouseEvent(getByText('3'), 'contextmenu');
      dispatchMouseEvent(await waitFor(() => getByText('Set filter')), 'mouseover');
      await click('count less than 3');
      await waitFor(() => expect(heldResponses).toHaveLength(2));

      // The response for the first page arrives before the one for the other page
      await release(1);
      await waitFor(() => expect(getNames()).toEqual(['A', 'B']));
      await release(0);
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getNames()).toEqual(['A', 'B']);
    });

    it('are filtered and counted if they are sorted while the filter is loading', async () => {
      showRelation();
      await waitFor(() => getByText('3 objects'));
      heldResponses = [];
      await setMinimum(2);

      await click('name');
      await release(2);
      await waitFor(() => getByText('1 object'));
      await release(0);
      await release(1);
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getNames()).toEqual(['C']);
      expect(getByText('1 object')).toBeDefined();
    });

    it.each([
      ['the object with the relation', 0],
      ['the relation', 1],
    ])('are not shown anymore if a class is opened while %s is loading', async (_, index) => {
      heldResponses = [];
      showRelation();
      if (index > 0) {
        await release(0);
      }
      await waitFor(() => expect(heldResponses).toHaveLength(index + 1));

      await click('Item');
      await release(index + 1);
      await waitFor(() => getByText('3 objects • Public Read and Write enabled'));
      const outdatedResponse = heldResponses[index];
      heldResponses = null;
      outdatedResponse();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getByText('3 objects • Public Read and Write enabled')).toBeDefined();
    });

    it('are left for the previous page with the back button after a refresh', async () => {
      window.history.pushState(null, '', '/apps/App/browser/Other');
      showBrowser({ Router: BrowserRouter, path: '/apps/App/browser/Other' });
      await waitFor(() => getByText('View relation'));
      clickArrow('View relation');
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
      await click('Refresh');
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));

      window.history.back();

      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Other'));
      await waitFor(() => getByText('1 object • Public Read and Write enabled'));
      await waitFor(() => expect(container.querySelectorAll('.tableRow')).toHaveLength(1));
      expect(getByText('View relation')).toBeDefined();
    });

    it('are the ones of the URL after going back from the relation of a listed object', async () => {
      schemas.Item.fields.similar = { type: 'Relation', targetClass: 'Item' };
      rows.forEach(row => (row.similar = { __type: 'Relation', className: 'Item' }));
      relations['idA.similar'] = ['idB', 'idC'];
      relations['idB.similar'] = ['idC'];
      const path = '/apps/App/browser/Item/idA/similar';
      window.history.pushState(null, '', path);
      showBrowser({ Router: BrowserRouter, path });
      await waitFor(() => expect(getNames()).toEqual(['B', 'C']));
      clickArrow('View relation', 'B');
      await waitFor(() => expect(getNames()).toEqual(['C']));

      window.history.back();

      await waitFor(() => expect(getNames()).toEqual(['B', 'C']));
      expect(getUrl()).toBe(path);
      expect(getByText('\'similar\' on idA')).toBeDefined();
    });

    it.each(['Refresh', 'name'])(
      'are the ones of the URL after going back to another relation and clicking %s while it is loading',
      async text => {
        schemas.Item.fields.similar = { type: 'Relation', targetClass: 'Item' };
        rows.forEach(row => (row.similar = { __type: 'Relation', className: 'Item' }));
        relations['idA.similar'] = ['idB'];
        showRelation({ Router: BrowserRouter });
        await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
        clickArrow('View relation', 'A');
        await waitFor(() => expect(getNames()).toEqual(['B']));
        heldResponses = [];

        window.history.back();
        // The object with the relation of the URL is loading
        await waitFor(() => expect(heldResponses).toHaveLength(1));
        const { calls } = Parse.CoreManager.getRESTController().request.mock;
        const requestCount = calls.length;
        await click(text);
        const held = heldResponses;
        heldResponses = null;
        held.forEach(release => release());

        await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
        expect(getByText('\'items\' on other1')).toBeDefined();
        if (text === 'name') {
          // The relation of the URL is loaded in the new order
          const queries = calls.slice(requestCount).filter(([, path, data]) => path === 'classes/Item' && !data.count);
          expect(queries.some(([, , data]) => /^-?name$/.test(data.order))).toBe(true);
        }
      }
    );

    it('are not shown anymore if the object with the relation of the URL is gone after going back', async () => {
      schemas.Item.fields.similar = { type: 'Relation', targetClass: 'Item' };
      rows.forEach(row => (row.similar = { __type: 'Relation', className: 'Item' }));
      relations['idA.similar'] = ['idB'];
      showRelation({ Router: BrowserRouter });
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
      clickArrow('View relation', 'A');
      await waitFor(() => expect(getNames()).toEqual(['B']));
      isRejected = true;

      window.history.back();

      await waitFor(() => getByText('Server error.'));
      expect(container.querySelectorAll('.tableRow')).toHaveLength(0);
    });

    it('are loaded again for another app with the same IDs', async () => {
      const getParentLoads = () =>
        Parse.CoreManager.getRESTController().request.mock.calls.filter(
          ([, path, data]) => path === 'classes/Other' && data.where?.objectId === 'other1'
        ).length;
      showRelation({ Router: BrowserRouter });
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
      expect(getParentLoads()).toBe(1);

      heldResponses = [];
      window.history.pushState(null, '', '/apps/App2/browser/Other/other1/items');
      window.dispatchEvent(new PopStateEvent('popstate'));

      await waitFor(() => expect(getParentLoads()).toBe(2));
      // The objects of the previous app are not shown while the relation of the URL loads
      await waitFor(() => expect(getNames()).toEqual([]));
      const held = heldResponses;
      heldResponses = null;
      held.forEach(release => release());
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
    });

    it('stay after going back from a filter that was applied twice', async () => {
      showRelation({ Router: BrowserRouter });
      await waitFor(() => getByText('3 objects'));
      await setMinimum(1);
      await waitFor(() => getByText('2 objects'));
      const url = getUrl();
      const { length } = window.history;
      await click('Filtered');
      await click('Apply');
      await waitFor(() => expect(window.history).toHaveLength(length + 1));
      // The filter is loaded again before going back
      await new Promise(resolve => setTimeout(resolve, 50));

      window.history.back();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getUrl()).toBe(url);
      expect(getByText('\'items\' on other1')).toBeDefined();
      expect(getNames()).toEqual(['B', 'C']);
    });

    it('are filtered by the filter in the URL after a refresh while the filter is loading', async () => {
      showRelation({ Router: BrowserRouter });
      await waitFor(() => getByText('3 objects'));
      heldResponses = [];
      await setMinimum(2);
      const filtered = heldResponses;
      heldResponses = null;

      await click('Refresh');
      await waitFor(() => getByText('1 object'));
      filtered.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getNames()).toEqual(['C']);
      expect(getUrl()).toContain('filters=');
    });

    // The requests of the SDK with the path, after the request with the index
    const getRequests = (path, from = 0) =>
      Parse.CoreManager.getRESTController()
        .request.mock.calls.slice(from)
        .filter(call => call[1] === path)
        .map(([, , data]) => data);

    it('show page size 100 if a smaller page size was remembered', async () => {
      window.localStorage.setItem('browserLimit', '2');
      showRelation({ Router: BrowserRouter });
      await waitFor(() => getByText('3 objects'));
      const { calls } = Parse.CoreManager.getRESTController().request.mock;
      const requestCount = calls.length;

      const select = container.querySelector('select');
      select.value = '100';
      select.dispatchEvent(new Event('change', { bubbles: true }));

      await waitFor(() =>
        expect(
          calls
            .slice(requestCount)
            .some(([, path, data]) => path === 'classes/Item' && !data.count && data.limit === 100 && data.where.$relatedTo)
        ).toBe(true)
      );
      expect(getByText('\'items\' on other1')).toBeDefined();
    });

    it('show the next page after a click on the arrow', async () => {
      window.localStorage.setItem('browserLimit', '2');
      showRelation({ Router: BrowserRouter });
      await waitFor(() => getByText('3 objects'));

      await click('⮕');

      await waitFor(() => expect(getNames()).toEqual(['C']));
      expect(getUrl()).toContain('skip=2');
      expect(getByText('\'items\' on other1')).toBeDefined();
    });

    it('are given to a script of their class', async () => {
      showRelation();
      await waitFor(() => getByText('3 objects'));
      selectRow('A');

      await click('Script');
      await click('Run script on selected row...');
      await waitFor(() => getByText('Run'));
      const buttons = [...document.querySelectorAll('[data-modal] button')];
      dispatchMouseEvent(buttons.find(({ textContent }) => textContent === 'Run'), 'click');

      await waitFor(() => expect(getRequests('functions/run')).toHaveLength(1));
      expect(getRequests('functions/run')[0].object).toEqual({
        __type: 'Pointer',
        className: 'Item',
        objectId: 'idA',
      });
      // The row is loaded again after the script
      await waitFor(() =>
        expect(getRequests('classes/Item').map(({ where }) => where)).toContainEqual({ objectId: { $in: ['idA'] } })
      );
    });

    it('are exported from their class', async () => {
      relations['other1.items'] = ['idA', 'idB'];
      window.URL.createObjectURL = jest.fn(() => 'blob:export');
      showRelation();
      await waitFor(() => getByText('2 objects'));
      selectRow('A');

      await click('Data');
      await click('Export 1 selected row');
      let start = Parse.CoreManager.getRESTController().request.mock.calls.length;
      await click('Export');
      await waitFor(() => expect(getRequests('classes/Item', start)).toHaveLength(1));
      expect(getRequests('classes/Item', start)[0].where).toEqual({ objectId: { $in: ['idA'] } });

      await click('Data');
      await click('Export all rows');
      await waitFor(() => expect(document.querySelector('[data-modal]').textContent).toContain('Estimated row count: 2'));
      enterText(document.querySelector('[data-modal] input[placeholder="export all"]'), 'export all');
      start = Parse.CoreManager.getRESTController().request.mock.calls.length;
      await click('Export');
      await waitFor(() => expect(getRequests('classes/Item', start)).toHaveLength(1));
      expect(JSON.stringify(getRequests('classes/Item', start)[0].where)).toContain('"$relatedTo"');
    });

    it('are estimated with all objects of the relation for an export of all rows, also with a filter', async () => {
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'gt', compareTo: 1 } });
      await waitFor(() => getByText('2 objects'));

      await click('Data');
      await click('Export all rows');

      await waitFor(() => expect(document.querySelector('[data-modal]')?.textContent).toContain('Estimated row count: 3'));
    });

    it('are estimated as unknown for an export of all rows if they can not be counted', async () => {
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'gt', compareTo: 1 } });
      await waitFor(() => getByText('2 objects'));
      countError = serverError;

      await click('Data');
      await click('Export all rows');

      await waitFor(() => expect(document.querySelector('[data-modal]')?.textContent).toContain('Estimated row count: unknown'));
      expect(document.querySelector('[data-modal]').textContent).toContain('Estimated export size: unknown');
    });

    it('are estimated with an unknown size for an export of all rows if none matches the filter', async () => {
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'gt', compareTo: 5 } });
      await waitFor(() => getByText('No rows of this relation match the filter.'));

      await click('Data');
      await click('Export all rows');

      await waitFor(() => expect(document.querySelector('[data-modal]')?.textContent).toContain('Estimated row count: 3'));
      expect(document.querySelector('[data-modal]').textContent).toContain('Estimated export size: unknown');
    });

    it('are not exported if another view is opened while they are counted', async () => {
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'gt', compareTo: 1 } });
      await waitFor(() => getByText('2 objects'));
      heldCounts = [];
      await click('Data');
      await click('Export all rows');
      await waitFor(() => expect(heldCounts).toHaveLength(1));

      await click('Item');
      await waitFor(() => expect(getNames()).toEqual(['A', 'B', 'C']));
      const held = heldCounts;
      heldCounts = null;
      held.forEach(release => release());
      await waitFor(() => getByText('3 objects • Public Read and Write enabled'));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(document.querySelector('[data-modal]')).toBeNull();
    });

    it('have their filters saved and deleted for their class', async () => {
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'gt', compareTo: 1 } });
      await waitFor(() => getByText('2 objects'));
      await click('Filtered');
      const icon = name =>
        [...document.querySelectorAll('#browserFilterPopover use')]
          .find(use => use.getAttribute('xlink:href')?.endsWith(`#${name}`))
          .closest('span');

      dispatchMouseEvent(await waitFor(() => icon('down-solid')), 'click');
      const nameInput = await waitFor(() => {
        const input = document.querySelector('input[placeholder="Enter filter name..."]');
        expect(input).not.toBeNull();
        return input;
      });
      enterText(nameInput, 'Big');
      dispatchMouseEvent(icon('check'), 'click');

      await waitFor(() =>
        expect(ClassPreferences.getPreferences(app.applicationId, 'Item').filters?.map(({ name }) => name)).toEqual([
          'Big',
        ])
      );
      expect(ClassPreferences.getPreferences(app.applicationId, 'Other').filters ?? []).toEqual([]);

      await click('Filtered');
      dispatchMouseEvent(await waitFor(() => icon('down-solid')), 'click');
      dispatchMouseEvent(await waitFor(() => icon('trash-solid')), 'click');
      await click('Delete');

      await waitFor(() => expect(ClassPreferences.getPreferences(app.applicationId, 'Item').filters).toEqual([]));
    });

    it('are replaced by a hint if the relation is empty', async () => {
      rows = [];
      showRelation();

      await waitFor(() => getByText('This relation has no rows. Attach existing rows or create row.'));
    });

    it('are replaced by a hint if none matches the filter', async () => {
      showRelation({ filter: { class: 'Item', field: 'count', constraint: 'gt', compareTo: 5 } });

      await waitFor(() => getByText('No rows of this relation match the filter.'));
    });

    it('keep the row count of their class unknown when one is created', async () => {
      // The rows of the classes are never counted
      jest.spyOn(app, 'getClassCount').mockReturnValue(new Promise(() => {}));
      showRelation();
      await waitFor(() => getByText('3 objects'));
      await click('Edit');
      await click('Create Item and attach');

      await click('Add');

      await waitFor(() => getByText('4 objects'));
      expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
    });
  });

  it('opens the first class in place of a URL without a class if the schema is already loaded', async () => {
    await loadSchema();
    window.history.pushState(null, '', '/apps/App/browser');
    const { length } = window.history;

    await renderBrowser({ Router: BrowserRouter });

    expect(window.location.pathname).toBe('/apps/App/browser/Item');
    expect(window.history.length).toBe(length);
  });

  it('opens the first class if the schema is already loaded and the computer is slow', async () => {
    showBrowserOfApps('/apps/App/config');
    await waitFor(() => getByText('Config'));
    await loadSchema();
    // React pauses the rendering after every few components if each look at the clock takes half a millisecond
    let now = performance.now();
    const clock = jest.spyOn(performance, 'now').mockImplementation(() => (now += 0.5));
    // React warns about other components that are updated before they are mounted
    jest.spyOn(console, 'error').mockImplementation(() => {});

    navigate('/apps/App/browser');
    // The clock is slow only until the page is mounted, because every pause takes longer on Windows
    await waitFor(() => expect(container.textContent).not.toContain('Config'));
    clock.mockRestore();

    await waitFor(() => getByText(rows[0].name));
  });

  it('opens the first class that still exists if the loaded schema is older than a minute', async () => {
    schemas._Audience = { ...schemas.Other, className: '_Audience' };
    await loadSchema();
    delete schemas._Audience;
    expireSchema(app);
    const held = (heldSchemas = []);

    showBrowser({ path: '/apps/App/browser' });
    await waitFor(() => expect(held).not.toHaveLength(0));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(held).toHaveLength(1);
    heldSchemas = null;
    held.forEach(release => release());

    await waitFor(() => getByText(rows[0].name));
  });

  it('stays at the class that the URL names if the schema is already loaded', async () => {
    await loadSchema();
    window.history.pushState(null, '', '/apps/App/browser/Other');

    showBrowser({ Router: BrowserRouter });
    await waitFor(() => getByText('0 objects • Public Read and Write enabled'));
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(window.location.pathname).toBe('/apps/App/browser/Other');
  });

  it('does not open the first class if the data browser was left while the schema was loading', async () => {
    await loadSchema();
    expireSchema(app);
    const held = (heldSchemas = []);
    showBrowserOfApps('/apps/App/browser');
    await waitFor(() => expect(held).not.toHaveLength(0));
    navigate('/apps/App/config');
    await waitFor(() => getByText('Config'));

    held.forEach(release => release());
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(pathname).toBe('/apps/App/config');
  });

  describe('the last opened location', () => {
    const getUrl = () => window.location.pathname + window.location.search;

    function rememberLocation(location) {
      window.localStorage.setItem(BROWSER_LAST_LOCATION, JSON.stringify([{ appId: 'App', location }]));
    }

    it('is not opened if the URL names a class', async () => {
      rememberLocation('/apps/App/browser/Other');
      window.history.pushState(null, '', '/apps/App/browser/Item');

      await renderBrowser({ Router: BrowserRouter });
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getUrl()).toBe('/apps/App/browser/Item');
    });

    it('is opened if the URL names no class', async () => {
      window.history.pushState(null, '', '/apps/App/browser/Item?limit=10');
      await renderBrowser({ Router: BrowserRouter });
      // Another page of the dashboard is opened
      flushSync(() => root.render(<div />));

      window.history.pushState(null, '', '/apps/App/browser');
      await renderBrowser({ Router: BrowserRouter });

      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Item?limit=10'));
    });

    it('is opened without the first class before it if the schema is already loaded', async () => {
      await loadSchema();
      rememberLocation('/apps/App/browser/Other');
      window.history.pushState(null, '', '/apps/App/browser');
      const replaceState = jest.spyOn(window.history, 'replaceState');

      showBrowser({ Router: BrowserRouter });
      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Other'));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getUrl()).toBe('/apps/App/browser/Other');
      expect(replaceState.mock.calls.flat()).not.toContain('/apps/App/browser/Item');
    });

    it('is not opened if the page crashed there', async () => {
      root.unmount();
      root = createRoot(container, rootOptions);
      window.history.pushState(null, '', '/apps/App/browser/Item');
      await renderBrowser({ Router: BrowserRouter });
      await click('Other');
      await waitFor(() => getByText('0 objects • Public Read and Write enabled'));
      const crash = jest.spyOn(BrowserTable.prototype, 'render').mockImplementation(() => {
        throw new Error('Crash');
      });
      await click('Refresh');
      await waitFor(() => expect(container.textContent).toBe(''));
      crash.mockRestore();
      // jsdom has no reportError, so the error is reported as an error event like React does
      expect(errors).toEqual(['Crash']);

      window.history.pushState(null, '', '/apps/App/browser');
      showBrowser({ Router: BrowserRouter });
      await waitFor(() => getByText('Create a class'));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getUrl()).toBe('/apps/App/browser/Item');
    });
  });

  describe('the row count of a class in the sidebar', () => {
    it('stays when the first class is opened while other classes are still counted', async () => {
      // The list of apps counts the rows of some classes before an app is opened
      await app.getClassCount('Item');
      const held = (heldCounts = []);
      showBrowser({ path: '/apps/App/browser' });
      await waitFor(() => getByText(rows[0].name));
      await waitFor(() => expect(held).not.toHaveLength(0));

      held.forEach(release => release());
      await waitFor(() => expect(getSidebarEntry('Other')).toBe('Other0'));

      expect(getSidebarEntry('Item')).toBe(`Item${rows.length}`);
    });

    it('is not the one of the app that was opened before while the rows are counted', async () => {
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${rows.length}`));
      heldCounts = [];

      navigate('/apps/SecondApp/browser/Item');

      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${counting}`));
    });

    it('is a question mark if the rows can not be counted', async () => {
      countError = serverError;
      // The error is logged
      jest.spyOn(console, 'error').mockImplementation(() => {});

      showBrowser();

      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${uncounted}`));
      expect(console.error).toHaveBeenCalledWith('Failed to fetch class counts', countError);
    });

    it('is still marked as counted when the rows of another class can not be counted', async () => {
      countError = serverError;
      jest.spyOn(console, 'error').mockImplementation(() => {});
      const held = (heldCounts = []);
      showBrowser();
      await waitFor(() => expect(held).toHaveLength(2));

      // The classes are counted in the order of the schema, so the first count is the one of Item
      held[0]();
      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${uncounted}`));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getSidebarEntry('Other')).toBe(`Other${counting}`);
    });

    it('is marked as counted when rows that could not be counted are counted again', async () => {
      countError = serverError;
      jest.spyOn(console, 'error').mockImplementation(() => {});
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${uncounted}`));
      countError = null;
      heldCounts = [];

      // Without a class in the URL a class is opened, for which the classes are counted again
      navigate('/apps/App/browser');

      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${counting}`));
    });

    it('is not the mark of a count of the app that was opened before that fails afterwards', async () => {
      countError = serverError;
      jest.spyOn(console, 'error').mockImplementation(() => {});
      const held = (heldCounts = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => expect(held.some(release => release.isSecondApp)).toBe(true));

      held.filter(release => !release.isSecondApp).forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
    });

    describe('that is unknown', () => {
      // Opens the class Item, whose counts are held back
      async function showClass() {
        heldCounts = [];
        showBrowser();
        await waitFor(() => getByText(rows[0].name));
      }

      it('stays unknown when a row is deleted', async () => {
        await showClass();
        selectRow('A');
        await click('Edit');
        await click('Delete this row');

        await click('Delete');

        await waitFor(() => getByText('Item with id \'idA\' deleted'));
        expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
      });

      it('stays unknown when a row is added', async () => {
        await showClass();
        await click('Edit');
        await click('Add a row');

        await click('Add');

        await waitFor(() => getByText(`Item with id '${rows.at(-1).objectId}' created`));
        expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
      });

      it('stays unknown when a row is cloned', async () => {
        await showClass();
        const { length } = rows;
        selectRow('A');
        await click('Edit');
        await click('Clone this row');

        await click('Clone');

        await waitFor(() => expect(container.querySelectorAll('.tableRow')).toHaveLength(length + 1));
        expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
      });

      it('stays unknown when only some of the rows can be cloned', async () => {
        duplicateName = 'A';
        await showClass();
        selectRow('A');
        selectRow('B');
        await click('Edit');
        await click('Clone these rows');

        await click('Clone');

        await waitFor(() => getByText(duplicateError));
        expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
      });

      it('stays unknown when a row is cloned that could not be cloned before', async () => {
        duplicateName = 'A';
        await showClass();
        selectRow('A');
        await click('Edit');
        await click('Clone this row');
        await click('Clone');
        await waitFor(() => getByText(duplicateError));
        duplicateName = null;

        // The clone that the server refused is listed with a button to clone it
        await click('Clone');

        await waitFor(() => getByText(`Item with id '${rows.at(-1).objectId}' created`));
        expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
      });
    });
  });

  describe('the footer of a class with an unknown row count', () => {
    // The text of the footer without the page sizes
    function getFooter() {
      const footer = container.querySelector('select').parentElement.cloneNode(true);
      footer.querySelector('select').remove();
      return footer.textContent;
    }

    // The name of the first row of the table
    const getFirstName = () =>
      [...container.querySelector('.tableRow').querySelectorAll('*')]
        .map(element => element.textContent)
        .find(text => /^name \d+$/.test(text));

    // Opens a page of the class, whose counts are held back
    function showPage(search) {
      rows = Array.from({ length: 25 }, (_, i) => ({ objectId: `id${i}`, name: `name ${i}`, count: i }));
      heldCounts = [];
      window.history.pushState(null, '', `/apps/App/browser/Item${search}`);
      showBrowser({ Router: BrowserRouter });
    }

    it('shows "..." in place of the number of objects and of pages while the rows are counted', async () => {
      showPage('?limit=10');
      await waitFor(() => getByText(rows[0].name));

      expect(getFooter()).toBe(`${counting} objects|per page|Objects 1 to 10Pageof ${counting}|⬅︎⮕`);
    });

    it('shows "?" in place of these numbers if the rows can not be counted', async () => {
      countError = serverError;
      // The error is logged
      jest.spyOn(console, 'error').mockImplementation(() => {});
      showPage('?limit=10');
      await waitFor(() => expect(heldCounts).not.toHaveLength(0));

      heldCounts.forEach(release => release());

      await waitFor(() => expect(getFooter()).toBe(`${uncounted} objects|per page|Objects 1 to 10Pageof ${uncounted}|⬅︎⮕`));
    });

    it('shows the objects of a later page', async () => {
      showPage('?skip=10&limit=10');
      await waitFor(() => getByText(rows[10].name));

      expect(getFooter()).toBe(`${counting} objects|per page|Objects 11 to 20Pageof ${counting}|⬅︎⮕`);
    });

    it('ends the range at the last row of a page that is not full', async () => {
      showPage('?skip=20&limit=10');
      await waitFor(() => getByText(rows[20].name));

      expect(getFooter()).toBe(`${counting} objects|per page|Objects 21 to ${rows.length}Pageof ${counting}|⬅︎⮕`);
    });

    it('opens the next page', async () => {
      showPage('?limit=10');
      await waitFor(() => getByText(rows[0].name));

      await click('⮕');

      await waitFor(() => expect(window.location.search).toBe('?skip=10&limit=10'));
      await waitFor(() => expect(getFirstName()).toBe(rows[10].name));
    });

    it('opens the previous page', async () => {
      showPage('?skip=20&limit=10');
      await waitFor(() => getByText(rows[20].name));

      await click('⬅︎');

      await waitFor(() => expect(window.location.search).toBe('?skip=10&limit=10'));
      await waitFor(() => expect(getFirstName()).toBe(rows[10].name));
    });

    it('opens the page that is entered', async () => {
      showPage('?limit=10');
      await waitFor(() => getByText(rows[0].name));
      const field = [...container.querySelectorAll('input[type="text"]')].pop();

      enterText(field, '3');
      field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));

      await waitFor(() => expect(window.location.search).toBe('?skip=20&limit=10'));
      await waitFor(() => expect(getFirstName()).toBe(rows[20].name));
    });

    it('leads back from a page after the last one once the rows are counted', async () => {
      showPage('?skip=40&limit=10');
      await waitFor(() => getByText('No data to display'));
      await waitFor(() => expect(heldCounts).not.toHaveLength(0));
      heldCounts.forEach(release => release());
      await waitFor(() => getByText(`${rows.length} objects`));

      await click('⬅︎');

      await waitFor(() => expect(window.location.search).toBe('?skip=30&limit=10'));
    });
  });

  describe('another app that is opened', () => {
    // The class Item of the second app has one row and can only be read
    const secondItem = '1 object • Public Read enabled';

    it('keeps its classes when the app that was opened before answers late', async () => {
      const held = (heldSchemas = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      heldSchemas = null;
      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText('Extra'));

      held.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      getByText('Extra');
      expect(() => getByText('Other')).toThrow();
    });

    it('keeps its permissions when the app that was opened before answers late', async () => {
      const held = (heldSchemas = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      heldSchemas = null;
      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText(secondItem));

      held.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      getByText(secondItem);
    });

    it('does not show the permissions of the app that was opened before while its schema is fetched again', async () => {
      showBrowserOfApps('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText(secondItem));
      navigate('/apps/App/browser/Item');
      await waitFor(() => getByText(`${rows.length} objects • Public Read and Write enabled`));
      expireSchema(secondApp);
      const held = (heldSchemas = []);

      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(() => getByText('Public Read and Write enabled')).toThrow();
      held.forEach(release => release());
      await waitFor(() => getByText(secondItem));
    });

    it('shows its rows', async () => {
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => getByText(rows[0].name));

      navigate('/apps/SecondApp/browser/Item');

      await waitFor(() => getByText('Z'));
      expect(() => getByText(rows[0].name)).toThrow();
    });

    it('offers its config parameters, not those of the app that was opened before', async () => {
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => getByText(rows[0].name));
      navigate('/apps/SecondApp/browser/Extra');

      await click('Z');
      dispatchMouseEvent(getByText('Z'), 'dblclick');
      await waitFor(() => expect(container.querySelector('textarea')).not.toBeNull());
      const editor = container.querySelector('textarea');
      editor.select();
      dispatchMouseEvent(editor, 'contextmenu', { altKey: true });
      dispatchMouseEvent(await waitFor(() => getByText('Add to config parameter...')), 'mouseover');

      await waitFor(() => getByText('secondList'));
      expect(() => getByText('list')).toThrow();
    });

    it('does not show the row counts of the app that was opened before', async () => {
      const held = (heldCounts = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      heldCounts = null;
      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText(secondItem));

      held.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      getByText(secondItem);
    });

    it('does not show the row counts of the app that was opened before while its schema is fetched again', async () => {
      showBrowserOfApps('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText(secondItem));
      const held = (heldCounts = []);
      navigate('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      heldCounts = null;
      expireSchema(secondApp);
      const heldSchemasOfSecondApp = (heldSchemas = []);

      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => expect(heldSchemasOfSecondApp).not.toHaveLength(0));
      held.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(() => getByText(`${rows.length} objects`)).toThrow();
    });

    it('does not show the mark of a failed count of the app that was opened before while its schema is fetched again', async () => {
      showBrowserOfApps('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText(secondItem));
      countError = serverError;
      jest.spyOn(console, 'error').mockImplementation(() => {});
      navigate('/apps/App/browser/Item');
      await waitFor(() => expect(getSidebarEntry('Item')).toBe(`Item${uncounted}`));
      countError = null;
      expireSchema(secondApp);
      const held = (heldSchemas = []);

      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getSidebarEntry('Item')).toBe(`Item${counting}`);
    });

    it('counts its rows while the rows of the app that was opened before are still counted', async () => {
      const held = (heldCounts = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      heldCounts = null;

      navigate('/apps/SecondApp/browser/Item');

      await waitFor(() => getByText(secondItem));
    });

    it('is not counted a second time when the rows of the app that was opened before have been counted', async () => {
      const held = (heldCounts = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => expect(held.filter(release => release.isSecondApp)).toHaveLength(2));
      held.filter(release => !release.isSecondApp).forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      // Without a class in the URL a class is opened, for which the schema is fetched again
      navigate('/apps/SecondApp/browser');
      await waitFor(() => expect(pathname).toBe('/apps/SecondApp/browser/Extra'));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(held.filter(release => release.isSecondApp)).toHaveLength(2);
    });

    it('is counted again when it is opened again, without the counts that were requested before', async () => {
      const held = (heldCounts = []);
      showBrowserOfApps('/apps/SecondApp/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      const requestedBefore = [...held];
      navigate('/apps/App/browser/Item');
      await waitFor(() => getByText(rows[0].name));
      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() =>
        expect(held.filter(release => release.isSecondApp).length).toBeGreaterThan(requestedBefore.length)
      );

      requestedBefore.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      getByText(counting);
    });

    it('opens its first class, not the first class of the app that was opened before', async () => {
      schemas._Installation = { ...schemas.Other, className: '_Installation' };
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => getByText(`${rows.length} objects • Public Read and Write enabled`));
      const held = (heldSchemas = []);

      navigate('/apps/SecondApp/browser');
      await waitFor(() => expect(held).not.toHaveLength(0));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(pathname).toBe('/apps/SecondApp/browser');
      held.forEach(release => release());
      await waitFor(() => expect(pathname).toBe('/apps/SecondApp/browser/Extra'));
    });

    it('lists its saved filters, not those of the app that was opened before', async () => {
      const filter = { name: 'Saved filter', id: 'filter', filter: JSON.stringify([{ field: 'name', constraint: 'exists' }]) };
      ClassPreferences.updatePreferences({ filters: [filter] }, app.applicationId, 'Item');
      showBrowserOfApps('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText('Z'));
      navigate('/apps/App/browser/Item');
      await waitFor(() => getByText(rows[0].name));
      // The saved filters of a class are listed after a click on the class
      dispatchMouseEvent(container.querySelector('a[title="Item"]'), 'click');
      await waitFor(() => getByText(filter.name));

      navigate('/apps/SecondApp/browser/Item');
      await waitFor(() => getByText('Z'));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(() => getByText(filter.name)).toThrow();
    });

    it('still gets the requests of the Parse SDK after the page of the app that was opened before got its schema', async () => {
      const held = (heldSchemas = []);
      showBrowserOfApps('/apps/App/browser/Item');
      await waitFor(() => expect(held).not.toHaveLength(0));
      heldSchemas = null;
      navigate('/apps/SecondApp/config');
      await waitFor(() => getByText('Config'));

      held.forEach(release => release());
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(Parse.applicationId).toBe(secondApp.applicationId);
    });
  });

  describe('the export of all rows', () => {
    // The texts of the files that were exported
    let files;

    beforeEach(() => {
      files = [];
      window.URL.createObjectURL = jest.fn(file => {
        files.push(file);
        return 'blob:export';
      });
      // jsdom does not implement navigation, which a click on the link of a file starts
      jest.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    });

    const getText = file =>
      new Promise(resolve => {
        const reader = new FileReader();
        reader.onload = () => resolve(reader.result);
        reader.readAsText(file);
      });
    const getLines = async file => (await getText(file)).trim().split('\n');

    async function exportAllRows(beforeExport) {
      await click('Data');
      await click('Export all rows');
      enterText(await waitFor(() => getDialogField('input[placeholder="export all"]')), 'export all');
      await beforeExport?.();
      await click('Export');
    }

    // Chooses the JSON format in the dialog of the export, with or without indentation
    async function chooseJson(indentation) {
      dispatchMouseEvent(getDialogField('[role="combobox"]'), 'click');
      const option = await waitFor(() => {
        const element = [...document.querySelectorAll('[role="option"]')].find(({ textContent }) => textContent === '.json');
        if (!element) {
          throw new Error('No option .json');
        }
        return element;
      });
      dispatchMouseEvent(option, 'click');
      if (!indentation) {
        dispatchMouseEvent(await waitFor(() => getDialogField('.switch')), 'click');
      }
    }

    const createRows = count =>
      Array.from({ length: count }, (_, i) => ({ objectId: `id${String(i).padStart(3, '0')}`, name: `name ${i}`, count: i }));

    it.each([
      ['a multiple of 100', 100],
      ['not a multiple of 100', 150],
    ])('writes a file with all rows if their number is %s', async (_, count) => {
      rows = createRows(count);
      showBrowser();
      await waitFor(() => getByText(`${count} objects • Public Read and Write enabled`));

      await exportAllRows();

      await waitFor(() => expect(files).toHaveLength(1));
      expect(await getText(files[0])).toBe(`objectId,name,count\n${rows.map(row => `${row.objectId},${row.name},${row.count}\n`).join('')}`);
      await waitFor(() => expect(document.body.textContent).not.toContain('Exporting'));
    });

    it('writes a file with the column names if there are no rows', async () => {
      rows = [];
      showBrowser();
      await waitFor(() => getByText('0 objects • Public Read and Write enabled'));

      await exportAllRows();

      await waitFor(() => expect(files).toHaveLength(1));
      expect(await getText(files[0])).toBe('objectId,name,count\n');
      await waitFor(() => expect(document.body.textContent).not.toContain('Exporting'));
    });

    it.each([
      ['with', true, 2],
      ['without', false, undefined],
    ])('writes the rows into a JSON file %s indentation', async (_, indentation, space) => {
      rows = createRows(150);
      showBrowser();
      await waitFor(() => getByText('150 objects • Public Read and Write enabled'));

      await exportAllRows(() => chooseJson(indentation));

      await waitFor(() => expect(files).toHaveLength(1));
      const text = await getText(files[0]);
      const objects = JSON.parse(text);
      expect(objects).toHaveLength(150);
      expect(objects[149]).toEqual({ className: 'Item', objectId: 'id149', name: 'name 149', count: 149 });
      expect(text).toBe(JSON.stringify(objects, null, space));
    });

    it('writes a JSON file without objects if there are no rows', async () => {
      rows = [];
      showBrowser();
      await waitFor(() => getByText('0 objects • Public Read and Write enabled'));

      await exportAllRows(() => chooseJson(true));

      await waitFor(() => expect(files).toHaveLength(1));
      expect(await getText(files[0])).toBe('[]');
    });

    // Exports 150 rows, of which those with the given IDs have the given sizes and the others no size, and returns the number of lines of each file
    async function exportRowsOfSizes(sizes) {
      rows = createRows(150);
      showBrowser();
      await waitFor(() => getByText('150 objects • Public Read and Write enabled'));
      await exportAllRows(() => {
        jest.spyOn(TextEncoder.prototype, 'encode').mockImplementation(text => ({ length: sizes[text.split(',')[0]] ?? 0 }));
      });
      await waitFor(() => expect(isExportLoaded).toBe(true));
      await waitFor(() => expect(document.body.textContent).not.toContain('Exporting'));
      return Promise.all(files.map(async file => (await getLines(file)).length));
    }

    // The rows are separated by 149 line breaks
    it('writes the rows into one file of exactly 1 GB', async () => {
      expect(await exportRowsOfSizes({ id000: 2 ** 29, id100: 2 ** 29 - 149 })).toEqual([151]);
    });

    it('starts a new file before the rows of a file exceed 1 GB', async () => {
      expect(await exportRowsOfSizes({ id000: 2 ** 29, id100: 2 ** 29 - 148 })).toEqual([150, 2]);
    });

    it('writes a row that exceeds 1 GB into its own file', async () => {
      expect(await exportRowsOfSizes({ id000: 2 ** 31, id100: 2 ** 31 })).toEqual([2, 100, 2, 50]);
    });

    it('shows the error if the rows can not be loaded, and ends the export', async () => {
      await renderBrowser();
      exportError = new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'The export failed.');

      await exportAllRows();

      await waitFor(() => getByText('The export failed.'));
      expect(files).toEqual([]);
      // The note of the export doesn't come back after the error is hidden
      await new Promise(resolve => setTimeout(resolve, 3600));
      expect(document.body.textContent).not.toContain('The export failed.');
      expect(document.body.textContent).not.toContain('Exporting');
    }, 10000);
  });

  describe('the history of the browser', () => {
    async function renderAtUrl() {
      window.history.pushState(null, '', '/apps/App/browser/Item');
      await renderBrowser({ Router: BrowserRouter });
    }

    const getUrl = () => window.location.pathname + window.location.search;

    async function setPageSize(size) {
      const select = container.querySelector('select');
      select.value = `${size}`;
      select.dispatchEvent(new Event('change', { bubbles: true }));
      await waitFor(() => expect(getUrl()).toContain(`limit=${size}`));
    }

    it('loads the rows of page size 100 if a smaller page size was remembered', async () => {
      window.localStorage.setItem('browserLimit', '10');
      await renderAtUrl();
      const { calls } = Parse.CoreManager.getRESTController().request.mock;
      const requestCount = calls.length;

      const select = container.querySelector('select');
      select.value = '100';
      select.dispatchEvent(new Event('change', { bubbles: true }));

      await waitFor(() =>
        expect(calls.slice(requestCount).some(([, path, data]) => path === 'classes/Item' && !data.count && data.limit === 100)).toBe(true)
      );
      expect(getUrl()).toBe('/apps/App/browser/Item');
      expect(window.localStorage.getItem('browserLimit')).toBe('100');
    });

    it('removes the page size from the URL if page size 100 is chosen', async () => {
      await renderAtUrl();
      await setPageSize(20);
      // Lets the page render the URL with the page size
      await new Promise(resolve => setTimeout(resolve, 50));

      const select = container.querySelector('select');
      select.value = '100';
      select.dispatchEvent(new Event('change', { bubbles: true }));

      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Item'));
    });

    it.each([100, 10])('leads back to the previous class if a class without objects was opened with page size %s', async size => {
      window.localStorage.setItem('browserLimit', `${size}`);
      await renderAtUrl();
      await click('Other');
      await waitFor(() => getByText('0 objects • Public Read and Write enabled'));
      await new Promise(resolve => setTimeout(resolve, 50));

      window.history.back();

      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Item'));
      await waitFor(() => getByText('A'));
    });

    it.each([1, 2])('contains a page size once that is changed on page %s', async page => {
      rows = Array.from({ length: 25 }, (_, i) => ({ objectId: `id${i}`, name: `name ${i}`, count: i }));
      window.localStorage.setItem('browserLimit', '20');
      await renderAtUrl();
      if (page === 2) {
        await click('⮕');
        await waitFor(() => expect(getUrl()).toContain('skip=20'));
      }
      const { length } = window.history;

      await setPageSize(10);
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(window.history).toHaveLength(length + 1);
    });

    it('contains each page that was opened', async () => {
      rows = Array.from({ length: 25 }, (_, i) => ({ objectId: `id${i}`, name: `name ${i}`, count: i }));
      await renderAtUrl();
      await setPageSize(10);
      const { length } = window.history;

      await click('⮕');
      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Item?skip=10&limit=10'));
      window.history.back();

      await waitFor(() => expect(getUrl()).toBe('/apps/App/browser/Item?limit=10'));
      expect(window.history).toHaveLength(length + 1);
    });

    it.each([100, 10])('does not change if the field for the page is left without a change with page size %s', async size => {
      window.localStorage.setItem('browserLimit', `${size}`);
      await renderAtUrl();
      const { length } = window.history;
      const page = [...container.querySelectorAll('input[type="text"]')].pop();

      page.focus();
      page.blur();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(window.history).toHaveLength(length);
    });
  });

  describe('editing a cell', () => {
    // Opens the editor of the cell with the text, and enters another text
    async function edit(text, newText) {
      await click(text);
      dispatchMouseEvent(getByText(text), 'dblclick');
      const editor = await waitFor(() => {
        const element = container.querySelector('.editor textarea, .editor input');
        expect(element).not.toBeNull();
        return element;
      });
      enterText(editor, newText);
      await waitFor(() => expect(editor.value).toBe(newText));
    }

    it.each([
      ['another row', 'B'],
      ['another column', '1'],
      ['a column header', 'count'],
      ['a menu of the toolbar', 'Security'],
      ['the refresh button', 'Refresh'],
      ['another class', 'Other'],
    ])('saves the edited cell when %s is clicked', async (_, text) => {
      await renderBrowser();
      await edit('A', 'edited');

      await click(text);
      await waitFor(() => expect(savedRows).not.toEqual([]));
      await waitFor(() => expect(container.querySelector('.editor')).toBeNull());

      expect(savedRows).toEqual([{ idA: { name: 'edited' } }]);
    });

    it('saves a number in the edited cell when a text cell of another row is clicked', async () => {
      await renderBrowser();
      await edit('1', '5');

      await click('B');
      await waitFor(() => expect(savedRows).not.toEqual([]));

      expect(savedRows).toEqual([{ idA: { count: 5 } }]);
    });

    it('saves the edited cell after a right-click on another row', async () => {
      await renderBrowser();
      await edit('A', 'edited');

      dispatchMouseEvent(getByText('B'), 'contextmenu');
      await waitFor(() => getByText('Set filter'));
      await click('2');
      await waitFor(() => expect(savedRows).not.toEqual([]));

      expect(savedRows).toEqual([{ idA: { name: 'edited' } }]);
    });

    it('is still possible after a double click that selects a range of cells', async () => {
      await renderBrowser();
      await click('A');
      // Selecting a range unselects the single cell
      await click('2', { shiftKey: true });
      dispatchMouseEvent(getByText('2'), 'dblclick', { shiftKey: true });

      await edit('A', 'edited');
      await click('B');
      await waitFor(() => expect(savedRows).not.toEqual([]));

      expect(savedRows).toEqual([{ idA: { name: 'edited' } }]);
    });

    it('opens the ACL of a row from the dialog to edit the row', async () => {
      schemas.Item.fields.ACL = { type: 'ACL' };
      await renderBrowser();

      dispatchMouseEvent(getByText('B'), 'contextmenu');
      await click('Edit row');
      await click('Edit ACL');

      await waitFor(() => getByText('Save ACL'));
    });

    it('keeps the text in a new row when an existing row is clicked', async () => {
      await renderBrowser();
      await click('Edit');
      await click('Add a row');
      const cell = await waitFor(() => {
        const tableRows = container.querySelectorAll('.tableRow');
        expect(tableRows).toHaveLength(3);
        return tableRows[0].querySelectorAll('.cell')[1];
      });
      dispatchMouseEvent(cell, 'click');
      dispatchMouseEvent(cell, 'dblclick');
      const editor = await waitFor(() => {
        expect(container.querySelector('.editor textarea')).not.toBeNull();
        return container.querySelector('.editor textarea');
      });
      enterText(editor, 'new');
      await waitFor(() => expect(editor.value).toBe('new'));

      await click('B');
      await waitFor(() => expect(container.querySelector('.editor')).toBeNull());

      expect(savedRows).toEqual([]);
      expect(container.querySelectorAll('.tableRow')[0].textContent).toContain('new');
      expect(getByText('B')).toBeDefined();
    });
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

  describe('the graphs of a class that are stored in the browser', () => {
    const titleField = 'input[placeholder="Chart title"]';

    async function openGraphPanel() {
      await click('Graph');
      await click('Show Graph Panel');
    }

    // The menu of the graph panel, which it has while it shows a graph
    const getGraphMenu = () => container.querySelector('[aria-label="Select graph"]');

    // The title and the chart type of the graphs that the graph panel lists
    function getGraphs() {
      const menu = getGraphMenu();
      if (!menu) {
        return [];
      }
      dispatchMouseEvent(menu, 'click');
      const graphs = [...container.querySelectorAll('.dropdownItemTitle')].map(
        title => `${title.textContent} ${title.nextElementSibling.textContent}`
      );
      dispatchMouseEvent(menu, 'click');
      return graphs;
    }

    // Chooses an option of the dropdown that shows the text
    async function selectOption(text, option) {
      await click(text);
      await clickLast(option);
    }

    // The panel offers to create a graph itself, or in its menu while it shows a graph
    async function createGraph(title) {
      const menu = getGraphMenu();
      if (menu) {
        dispatchMouseEvent(menu, 'click');
      }
      await clickLast('Create Graph');
      enterText(await waitFor(() => getDialogField(titleField)), title);
      await selectOption('Select field', 'name');
      await click('+ Add Series');
      await selectOption('Select field(s)', 'count');
      await clickLast('Create Graph');
      await waitFor(() => getByText(title));
    }

    // Shows another graph in the panel
    async function selectGraph(title) {
      dispatchMouseEvent(getGraphMenu(), 'click');
      await click(title);
    }

    // Opens the dialog of the graph that the panel shows, and returns the field with its title
    async function editGraph() {
      dispatchMouseEvent(container.querySelector('[aria-label="Edit graph configuration"]'), 'click');
      return await waitFor(() => getDialogField(titleField));
    }

    // Closes the data browser and opens it again, which keeps what is stored in the browser
    async function reload() {
      flushSync(() => root.render(<div />));
      await renderBrowser();
    }

    beforeEach(async () => {
      await renderBrowser();
      await openGraphPanel();
      await createGraph('Graph A');
    });

    it('are still there after the page is loaded again', async () => {
      await reload();

      await waitFor(() => expect(getGraphs()).toEqual(['Graph A bar']));
    });

    it('are kept when a graph is added', async () => {
      await createGraph('Graph B');

      await reload();

      await waitFor(() => expect(getGraphs()).toEqual(['Graph A bar', 'Graph B bar']));
    });

    it('keep their order when one of them is changed', async () => {
      await createGraph('Graph B');
      await createGraph('Graph C');
      await selectGraph('Graph B');
      enterText(await editGraph(), 'Graph D');
      await selectOption('Bar Chart', 'Line Chart');
      await click('Update Graph');
      await waitFor(() => getByText('Graph D'));

      await reload();

      await waitFor(() => expect(getGraphs()).toEqual(['Graph A bar', 'Graph D line', 'Graph C bar']));
    });

    it('are kept when one of them is deleted', async () => {
      await createGraph('Graph B');
      await createGraph('Graph C');
      await selectGraph('Graph B');
      await editGraph();
      await click('Delete');
      await click('Confirm Delete');
      await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());

      await reload();
      // The panel is closed when a graph is deleted
      await openGraphPanel();

      await waitFor(() => expect(getGraphs()).toEqual(['Graph A bar', 'Graph C bar']));
    });

    it('are stored in place of an entry in the browser storage that is not a list', async () => {
      const { localStorage } = window;
      const key = Object.keys(localStorage).find(name => localStorage.getItem(name).includes('Graph A'));
      localStorage.setItem(key, 'null');
      await reload();
      await createGraph('Graph B');

      await reload();

      await waitFor(() => expect(getGraphs()).toEqual(['Graph B bar']));
    });

    it('are kept when a graph is added before they are loaded', async () => {
      heldSettings = [];
      await reload();
      expect(getGraphMenu()).toBeNull();
      await createGraph('Graph B');
      heldSettings.forEach(release => release());
      heldSettings = null;

      await reload();

      await waitFor(() => expect(getGraphs()).toEqual(['Graph A bar', 'Graph B bar']));
    });
  });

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

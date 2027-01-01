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
import Parse from 'parse';
import * as AJAX from '../AJAX';
import { click, dispatchMouseEvent, enterText, getByText, waitFor } from './domHelpers';

// Jest can't load these ESM-only packages, which the data browser imports
jest.mock('react-dnd', () => ({
  DndProvider: ({ children }) => children,
  useDrag: () => [{}, () => {}],
  useDrop: () => [{}, () => {}],
}));
jest.mock('react-dnd-html5-backend', () => ({ HTML5Backend: {} }));

const Dashboard = require('../../dashboard/Dashboard').default;
const AppsManager = require('../AppsManager').default;
const ViewPreferencesManager = require('../ViewPreferencesManager').default;

let container;
let root;
// The apps of the dashboard config
let apps;
let appCount = 0;
// The names of the classes on the server of every app
let classNames;
// Resolves when the server may create a class
let classCreation;
// Errors that are thrown while the dashboard renders or in event listeners
let errors;

function handleError(event) {
  event.preventDefault();
  errors.push(event.error.message);
}

// The schema of an app is kept between tests, so that every app needs its own ID
function createApp(appName, options) {
  return {
    appName,
    appId: `dashboardApp${appCount++}`,
    masterKey: 'masterKey',
    serverURL: 'http://localhost/parse',
    supportedPushLocales: [],
    ...options,
  };
}

const getSchema = className => ({
  className,
  fields: { objectId: { type: 'String' }, name: { type: 'String' } },
  classLevelPermissions: {},
});

// The Parse Server of every app: its class Item has one row, which is named after the app
async function request(method, path, data) {
  const appId = Parse.applicationId;
  await new Promise(resolve => setTimeout(resolve));
  if (path === 'serverInfo') {
    const schemas = { addField: true, removeField: true, addClass: true, removeClass: true };
    return { features: { schemas }, parseServerVersion: '9.11.0' };
  }
  const [route, className] = path.split('/');
  if (route === 'schemas' && method === 'GET') {
    return { results: classNames.map(getSchema) };
  }
  if (route === 'schemas' && method === 'POST') {
    await classCreation;
    classNames.push(className);
    return getSchema(className);
  }
  if (route === 'classes' && method === 'GET') {
    const results = className === 'Item' ? [{ objectId: 'idA', name: getRowName(appId) }] : [];
    return data.count ? { results: [], count: results.length } : { results };
  }
  if (route === 'config' && method === 'GET') {
    return { params: {}, masterKeyOnly: {} };
  }
  if (route === 'functions') {
    // The Cloud Function of a view answers with a link to the class Item
    return { result: [{ page: { __type: 'Link', url: 'browser/Item', isRelativeUrl: true, text: linkText } }] };
  }
  throw new Error(`Unexpected request ${method} ${path}`);
}

const getRowName = appId => `Row of ${appId}`;
const linkText = 'Items';

// The path of an address without its escapes; a name in the path must not start a query or a fragment
function getPath({ pathname, search, hash } = window.location) {
  expect(search + hash).toBe('');
  return decodeURIComponent(pathname);
}

// Waits for an element with the text, unless the dashboard fails before
function waitForText(text) {
  return waitFor(() => {
    expect(errors).toEqual([]);
    return getByText(text);
  });
}

function showDashboard(path) {
  window.history.replaceState(null, '', path);
  root.render(<Dashboard path="/" />);
}

// Stores the views or canvases of an app like the dashboard does
function store(name, items, app = apps[0]) {
  window.localStorage.setItem(`ParseDashboard:1:${app.appId}:${name}`, JSON.stringify(items));
}

beforeEach(() => {
  apps = [];
  classNames = ['Item'];
  classCreation = Promise.resolve();
  errors = [];
  window.addEventListener('error', handleError);
  jest.spyOn(AJAX, 'get').mockImplementation(async () => ({ apps }));
  // The dashboard sends these two requests while it renders, and they are answered when it has rendered
  const answer = value => new Promise(resolve => setTimeout(() => resolve(value)));
  jest.spyOn(AJAX, 'abortableGet').mockImplementation(() => ({ promise: answer({}) }));
  window.fetch = jest.fn(() => answer({ headers: new Headers() }));
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  // jsdom does not implement scrolling and this observer
  window.IntersectionObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  window.scrollTo = jest.fn();
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  // jsdom has no canvas either, with which a view measures the width of its columns
  jest
    .spyOn(window.HTMLCanvasElement.prototype, 'getContext')
    .mockReturnValue({ measureText: text => ({ width: text.length }) });
  // React warns about the legacy lifecycle methods of the components
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
  window.removeEventListener('error', handleError);
  // The apps of the dashboard are kept in a module
  AppsManager.apps().length = 0;
  window.localStorage.clear();
  window.history.replaceState(null, '', '/');
  jest.restoreAllMocks();
});

describe('Dashboard', () => {
  it.each(['/account', '/account/overview'])('shows that the page %s does not exist', async path => {
    window.history.replaceState(null, '', path);

    root.render(<Dashboard path="/" />);

    await waitFor(() => getByText('Oh no, we can\'t find that page!'));
  });

  it.each(['/apps/Unknown', '/apps/Unknown/browser/Item', '/apps/50%/browser'])(
    'replaces the address %s of an unknown app with the list of apps',
    async path => {
      apps = [createApp('App')];
      const { length } = window.history;

      showDashboard(path);

      await waitForText('App');
      expect(getPath()).toBe('/apps');
      expect(window.history.length).toBe(length);
    }
  );

  describe('a name with special characters in the sidebar', () => {
    // Characters that separate the parts of an address, are decoded in it or end its path
    const name = 'A/B 50%20 off? #1';

    it('leads to its view', async () => {
      apps = [createApp('App')];
      store('Views', [{ name, cloudFunction: 'links' }]);
      showDashboard('/apps/App/views');

      dispatchMouseEvent(await waitForText(name), 'click');

      await waitForText(linkText);
      expect(getPath()).toBe(`/apps/App/views/${name}`);
    });

    it('leads to the canvases of its group', async () => {
      apps = [createApp('App')];
      store('Canvases', [{ id: 'canvasA', name: 'Canvas A', group: name, elements: [] }]);
      showDashboard('/apps/App/canvas');

      dispatchMouseEvent(await waitForText(name), 'click');
      dispatchMouseEvent(await waitForText('Canvas A'), 'click');

      await waitFor(() => expect(getPath()).toBe('/apps/App/canvas/canvasA'));
    });
  });

  describe('the open view', () => {
    const name = 'Links';
    // Contains characters that have a meaning in an address
    const newName = '50% off?';

    // The toolbar shows the name in the address
    const getTitle = () => document.querySelector('.subsection').textContent;

    // The link to a view in the sidebar, which is followed by a pencil
    const getLink = name => document.querySelector(`a[title="${name}"]`);

    // The number of times that the data of a view was requested
    const getLoadCount = () =>
      Parse.CoreManager.getRESTController().request.mock.calls.filter(([, path]) => path === 'functions/links').length;

    // Saves a view with a name
    async function saveView(view, name) {
      dispatchMouseEvent(getLink(view).nextElementSibling, 'click');
      await waitForText('Update the data source configuration');
      enterText(document.querySelector('[data-modal] input'), name);
      await click('Save');
    }

    beforeEach(async () => {
      apps = [createApp('App'), createApp('Second app')];
      const views = [{ name, cloudFunction: 'links' }, { name: 'Other', cloudFunction: 'links' }];
      apps.forEach(app => store('Views', views, app));
      // The back button leads to the view with the same name in the second app
      window.history.replaceState(null, '', `/apps/Second%20app/views/${name}`);
      window.history.pushState(null, '', '/');
      showDashboard(`/apps/App/views/${name}`);
      await waitForText(linkText);
    });

    it('stays open if it is renamed', async () => {
      const { length } = window.history;

      await saveView(name, newName);

      await waitFor(() => expect(getTitle()).toBe(newName));
      await waitForText(linkText);
      expect(getPath()).toBe(`/apps/App/views/${newName}`);
      expect(window.history.length).toBe(length);
    });

    it('loads its data once after the list of views has arrived if it is renamed', async () => {
      let showViews;
      const list = new Promise(resolve => (showViews = resolve));
      jest.spyOn(ViewPreferencesManager.prototype, 'getViews').mockReturnValue(list);
      const loadedBefore = getLoadCount();

      await saveView(name, newName);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(getLoadCount()).toBe(loadedBefore);

      // Another view can have the old name
      showViews([{ name: newName, cloudFunction: 'links' }, { name, cloudFunction: 'links' }]);
      await waitFor(() => expect(getTitle()).toBe(newName));
      await waitForText(linkText);
      expect(getLoadCount()).toBe(loadedBefore + 1);
    });

    it('loads its data again if it is saved with the same name', async () => {
      const loadedBefore = getLoadCount();

      await saveView(name, name);

      await waitFor(() => expect(getLoadCount()).toBe(loadedBefore + 1));
    });

    it('does not load its data again if another view is renamed', async () => {
      const loadedBefore = getLoadCount();

      await saveView('Other', newName);

      await waitForText(newName);
      await new Promise(resolve => setTimeout(resolve, 50));
      expect(getLoadCount()).toBe(loadedBefore);
      expect(getTitle()).toBe(name);
    });

    it('keeps its address if its new name can not be saved', async () => {
      jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('The quota has been exceeded.');
      });
      jest.spyOn(console, 'error').mockImplementation(() => {});

      await saveView(name, newName);

      await waitForText('Failed to save view changes');
      await waitFor(() => expect(getLink(name)).not.toBeNull());
      await waitForText(linkText);
      expect(getPath()).toBe(`/apps/App/views/${name}`);
    });

    it.each([
      ['another view', async () => {
        await click('Other');
        await waitFor(() => expect(getTitle()).toBe('Other'));
      }],
      ['another page', async () => {
        await click('Browser');
        await waitForText(getRowName(apps[0].appId));
      }],
      ['the same view of another app', async () => {
        window.history.back();
        await waitForText('Second app');
      }],
    ])('is not opened again if %s is opened while its new name is saved', async (_, openPage) => {
      let showViews;
      const list = new Promise(resolve => (showViews = resolve));
      jest.spyOn(ViewPreferencesManager.prototype, 'getViews').mockReturnValueOnce(list);
      await saveView(name, newName);
      await openPage();
      const path = getPath();

      showViews([{ name: newName, cloudFunction: 'links' }]);
      await new Promise(resolve => setTimeout(resolve));

      expect(getPath()).toBe(path);
    });
  });

  describe('an app with special characters in its name', () => {
    // An apostrophe, which HTML escapes, and characters that end the path of a URL or are decoded in it
    const name = 'Tom\'s 50%20 off? A&B #1';

    it('opens from the list of apps', async () => {
      apps = [createApp(name)];
      showDashboard('/apps');

      // The card is clicked and not the name in it, an anchor without address that jsdom would follow
      dispatchMouseEvent((await waitForText(name)).closest('li'), 'click');

      await waitForText(getRowName(apps[0].appId));
      expect(getPath()).toBe(`/apps/${name}/browser/Item`);
    });

    it('opens through the apps menu', async () => {
      apps = [createApp('Plain'), createApp(name)];
      showDashboard('/apps/Plain/browser/Item');
      await waitForText(getRowName(apps[0].appId));
      // The name of the open app opens the menu
      await click('Plain');

      await click(name);

      await waitForText(getRowName(apps[1].appId));
      expect(getPath()).toBe(`/apps/${name}/browser/Item`);
    });

    it('is opened by its address', async () => {
      apps = [createApp(name)];

      showDashboard(`/apps/${encodeURIComponent(name)}`);

      await waitForText(getRowName(apps[0].appId));
      expect(getPath()).toBe(`/apps/${name}/browser/Item`);
    });

    it('shows the dialog for a column of a class that is created with it', async () => {
      apps = [createApp(name)];
      const rowName = getRowName(apps[0].appId);
      let createClass;
      classCreation = new Promise(resolve => (createClass = resolve));
      showDashboard(`/apps/${encodeURIComponent(name)}/browser/Item`);
      await waitForText(rowName);
      await click('Edit');
      await click('Add a class');
      enterText(await waitFor(() => getByText('Create a new class?') && document.querySelector('[data-modal] input')), 'Created');

      await click('Create & add columns');
      // The dialog opens the address of the class before the server has created it
      await waitFor(() => expect(document.body.textContent).not.toContain(rowName));
      createClass();

      await waitForText('Store another type of data in this class.');
      expect(getPath()).toBe(`/apps/${name}/browser/Created`);
    });

    it('is the target of a link in a view', async () => {
      apps = [createApp(name)];
      const view = { name: 'Links', cloudFunction: 'links' };
      store('Views', [view]);

      showDashboard(`/apps/${encodeURIComponent(name)}/views/${view.name}`);

      const link = await waitForText(linkText);
      // The page of the dashboard resolves relative links against its mount path
      const target = new URL(link.getAttribute('href'), `${window.location.origin}/`);
      expect(getPath(target)).toBe(`/apps/${name}/browser/Item`);
    });

    it('is opened by an address in which its name can not be decoded', async () => {
      apps = [createApp('100%')];

      showDashboard('/apps/100%/browser/Item');

      await waitForText(getRowName(apps[0].appId));
    });

    it('is found if another part of its address can not be decoded', async () => {
      apps = [createApp(name)];
      // The name of the view is typed into the address as it is
      const view = { name: '50%', cloudFunction: 'links' };
      store('Views', [view]);

      showDashboard(`/apps/${encodeURIComponent(name)}/views/${view.name}`);

      await waitForText(linkText);
    });

    it('is not taken for an app that is named like its encoded name', async () => {
      apps = [createApp('Foo@Foo'), createApp('Foo%40Foo')];
      // The name of the view is typed into the address as it is, so that the router can't decode the address
      const view = { name: '50%', cloudFunction: 'links' };
      store('Views', [view]);

      showDashboard(`/apps/${encodeURIComponent(apps[0].appName)}/views/${view.name}`);

      await waitForText(linkText);
    });

    it('opens its pages from the sidebar', async () => {
      apps = [createApp(name)];
      showDashboard(`/apps/${encodeURIComponent(name)}/browser/Item`);
      await waitForText(getRowName(apps[0].appId));

      await click('Views');

      await waitForText('Create a view');
      expect(getPath()).toBe(`/apps/${name}/views`);
    });
  });

  describe.each(['My apps', 'webapps', 'apps'])('an app named %s', name => {
    it('opens a routed page without showing Feature unavailable', async () => {
      apps = [createApp(name)];

      showDashboard(`/apps/${encodeURIComponent(name)}/browser/Item`);

      await waitForText(getRowName(apps[0].appId));
      expect(document.body.textContent).not.toContain('Feature unavailable');
    });

    it('opens a page without router props without showing Feature unavailable', async () => {
      apps = [createApp(name)];

      showDashboard(`/apps/${encodeURIComponent(name)}/settings`);

      await waitForText('Export Column Preferences');
      expect(document.body.textContent).not.toContain('Feature unavailable');
    });

    it('opens with appNameForURL containing apps', async () => {
      apps = [createApp('Plain', { appNameForURL: name })];

      showDashboard(`/apps/${encodeURIComponent(name)}/settings`);

      await waitForText('Export Column Preferences');
      expect(document.body.textContent).not.toContain('Feature unavailable');
    });
  });

  it('opens a page without router props when mounted under a path containing apps', async () => {
    apps = [createApp('My apps')];
    window.PARSE_DASHBOARD_PATH = '/my-apps/';
    try {
      showDashboard('/my-apps/apps/My%20apps/settings');

      await waitForText('Export Column Preferences');
      expect(document.body.textContent).not.toContain('Feature unavailable');
    } finally {
      delete window.PARSE_DASHBOARD_PATH;
    }
  });

  it('opens a page without router props when the mount path is typed in another case', async () => {
    apps = [createApp('Plain')];
    window.PARSE_DASHBOARD_PATH = '/dashboard/';
    try {
      showDashboard('/DASHBOARD/apps/Plain/settings/dashboard');

      await waitForText('Export Column Preferences');
      expect(document.body.textContent).not.toContain('Feature unavailable');
    } finally {
      delete window.PARSE_DASHBOARD_PATH;
    }
  });
});

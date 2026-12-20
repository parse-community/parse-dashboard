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
// The schemas on the server
let schemas;

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  // Every response arrives in a task of its own
  await new Promise(resolve => setTimeout(resolve));
  const [route, className] = path.split('/');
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
    return data.count
      ? { results: [], count: 1 }
      : { results: [{ objectId: 'idA', name: 'A', count: 1 }] };
  }
  if (route === 'classes') {
    return { results: [], count: 0 };
  }
  if (route === 'config') {
    return { params: {} };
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
  // The permissions are shown once the class counts are loaded
  await waitFor(() => getByText('1 object • Public Read and Write enabled'));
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
  };
  // The schema of an app is kept between tests, so that every test needs its own app
  const appConfig = {
    appName: 'App',
    appId: `browserApp${appCount++}`,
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

    document.body.dispatchEvent(
      new KeyboardEvent('keydown', { keyCode: 67, metaKey: true, bubbles: true })
    );

    expect(copy.mock.lastCall[0]).toBe('A\t1');
  });
});

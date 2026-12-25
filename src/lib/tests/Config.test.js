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
import equal from 'fast-deep-equal';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import Parse from 'parse';
import ParseApp from '../ParseApp';
import { CurrentApp } from '../../context/currentApp';
import { click, dispatchMouseEvent, enterText, getByText, waitFor } from './domHelpers';

const Config = require('../../dashboard/Data/Config/Config.react').default;

let container;
let root;
let app;
let appCount = 0;
// The config on the server
let params;
let masterKeyOnly;
// The app whose config was changed last
let changedAppId;
// Called while the config is fetched
let onFetch;
// Whether the server rejects changes of the config
let isRejected;

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  const appId = Parse.applicationId;
  await new Promise(resolve => setTimeout(resolve));
  if (path !== 'config') {
    throw new Error(`Unexpected request ${method} ${path}`);
  }
  if (method === 'GET') {
    onFetch();
    return JSON.parse(JSON.stringify({ params, masterKeyOnly }));
  }
  if (isRejected) {
    throw new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Server error.');
  }
  changedAppId = appId;
  Object.entries(data.params).forEach(([name, value]) => {
    if (value.__op === 'Delete') {
      delete params[name];
    } else if (value.__op === 'AddUnique') {
      params[name] = [...params[name], ...value.objects];
    } else if (value.__op === 'Remove') {
      params[name] = params[name].filter(entry => !value.objects.some(object => equal(object, entry)));
    } else {
      params[name] = value;
    }
    masterKeyOnly[name] = !!data.masterKeyOnly[name];
  });
  return { result: true };
}

async function renderConfig() {
  // The page reads its route from the URL
  window.history.replaceState(null, '', '/apps/App/config');
  root.render(
    <MemoryRouter>
      <CurrentApp.Provider value={app}>
        <Config />
      </CurrentApp.Provider>
    </MemoryRouter>
  );
  await waitFor(() => getByText(Object.keys(params)[0]));
}

function getField(selector) {
  const field = document.querySelector(`[data-modal] ${selector}`);
  if (!field) {
    throw new Error(`No field ${selector}`);
  }
  return field;
}

async function enterInto(selector, text) {
  enterText(await waitFor(() => getField(selector)), text);
  await waitFor(() => expect(getField(selector).value).toBe(text));
}

async function openDialog(param, icon) {
  const row = getByText(param).closest('tr');
  dispatchMouseEvent(row.querySelectorAll('.configActionIcon')[icon === 'add' ? 0 : 1], 'click');
}

// The latest value in the history of the parameter
function getLastHistoryValue(name) {
  const history = JSON.parse(window.localStorage.getItem(`${app.applicationId}_configHistory`));
  return history[name][0].value;
}

beforeEach(() => {
  params = { text: 'old' };
  masterKeyOnly = {};
  changedAppId = undefined;
  onFetch = () => {};
  isRejected = false;
  // The config of an app is kept between tests, so that every test needs its own app
  app = new ParseApp({
    appName: 'App',
    appId: `configApp${appCount++}`,
    masterKey: 'masterKey',
    serverURL: 'http://localhost/parse',
    supportedPushLocales: [],
    serverInfo: {
      features: { globalConfig: { create: true, read: true, update: true, delete: true } },
      parseServerVersion: '9.11.0',
    },
  });
  app.hasCheckedForMigraton = true;
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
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

describe('Config', () => {
  it('closes the dialog after a parameter was created', async () => {
    await renderConfig();

    await click('Create a parameter');
    await enterInto('input', 'created');
    await enterInto('textarea', 'value');
    await click('Create');

    await waitFor(() => expect(params.created).toBe('value'));
    await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());
  });

  it('shows the latest value of a parameter that was changed elsewhere', async () => {
    await renderConfig();
    params.text = 'changed elsewhere';
    masterKeyOnly.text = true;

    await click('text');

    await waitFor(() => expect(getField('textarea').value).toBe('changed elsewhere'));
  });

  it('does not overwrite a parameter that was changed elsewhere while it was edited', async () => {
    await renderConfig();
    await click('text');
    // The dialog is loaded once the saved value can be edited
    await new Promise(resolve => setTimeout(resolve, 100));
    params.text = 'changed elsewhere';

    await enterInto('textarea', 'edited');
    await click('Save');

    await waitFor(() =>
      getByText('Server value changed while editing, see diff view - overwrite it?')
    );
    expect(params.text).toBe('changed elsewhere');
    expect(getField('textarea').value).toBe('edited');

    // The last switch confirms to overwrite it
    dispatchMouseEvent([...document.querySelectorAll('[data-modal] .switch')].pop(), 'click');
    await click('Save');
    await waitFor(() => expect(params.text).toBe('edited'));
  });

  it('shows an error and keeps the dialog open if a parameter can not be saved', async () => {
    await renderConfig();
    await click('text');
    // The dialog is loaded once the saved value can be edited
    await new Promise(resolve => setTimeout(resolve, 100));
    isRejected = true;

    await enterInto('textarea', 'edited');
    await click('Save');

    await waitFor(() => getByText('Failed to save parameter: Server error.'));
    expect(getField('textarea').value).toBe('edited');
  });

  it.each([
    [false, 'closes the dialog and deletes the history'],
    [true, 'shows an error and keeps the dialog and the history'],
  ])('if deleting a parameter is rejected = %s, %s', async rejected => {
    const historyKey = `${app.applicationId}_configHistory`;
    window.localStorage.setItem(historyKey, JSON.stringify({ text: [{ value: 'old' }] }));
    await renderConfig();
    isRejected = rejected;

    dispatchMouseEvent([...getByText('text').closest('tr').querySelectorAll('a')].pop(), 'click');
    await enterInto('input', 'text');
    await click('Delete');

    if (rejected) {
      await waitFor(() => getByText('Failed to delete parameter: Server error.'));
      expect(getField('input').value).toBe('text');
    } else {
      await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());
    }
    expect('text' in params).toBe(rejected);
    expect(window.localStorage.getItem(historyKey) !== null).toBe(rejected);
  });

  it('adds the new array to the history when an entry is added', async () => {
    params = { list: ['a'] };
    await renderConfig();

    await openDialog('list', 'add');
    await enterInto('input', '"b"');
    await click('Add Unique');

    await waitFor(() => getByText('Entry added to list'));
    expect(params.list).toEqual(['a', 'b']);
    expect(getLastHistoryValue('list')).toEqual(['a', 'b']);
  });

  it('adds the new array to the history when an entry is removed', async () => {
    params = { list: ['a', 'b'] };
    await renderConfig();

    await openDialog('list', 'remove');
    await enterInto('input', '"b"');
    await click('Remove');

    await waitFor(() => getByText('Entry removed from list'));
    expect(params.list).toEqual(['a']);
    expect(getLastHistoryValue('list')).toEqual(['a']);
  });

  it('keeps the master key setting that was changed elsewhere when an entry is added', async () => {
    params = { list: ['a'] };
    await renderConfig();
    masterKeyOnly.list = true;

    await openDialog('list', 'add');
    await enterInto('input', '"b"');
    await click('Add Unique');

    await waitFor(() => getByText('Entry added to list'));
    expect(params.list).toEqual(['a', 'b']);
    expect(masterKeyOnly.list).toBe(true);
  });

  it('keeps the master key setting that was changed elsewhere when an entry is removed', async () => {
    params = { list: ['a', 'b'] };
    await renderConfig();
    masterKeyOnly.list = true;

    await openDialog('list', 'remove');
    await enterInto('input', '"b"');
    await click('Remove');

    await waitFor(() => getByText('Entry removed from list'));
    expect(masterKeyOnly.list).toBe(true);
  });

  it.each([
    ['add', 'Add Unique', 'Entry added to list'],
    ['remove', 'Remove', 'Entry removed from list'],
  ])('changes the config of its own app if another app is opened meanwhile (%s)', async (icon, button, note) => {
    params = { list: ['a', 'b'] };
    await renderConfig();
    onFetch = () => Parse.initialize('otherApp');

    await openDialog('list', icon);
    await enterInto('input', '"b"');
    await click(button);

    await waitFor(() => getByText(note));
    expect(changedAppId).toBe(app.applicationId);
  });

  it('removes entries by key from an array that was changed elsewhere', async () => {
    params = { list: [{ id: 1 }, { id: 2 }] };
    await renderConfig();
    params.list = [{ id: 1, name: 'changed elsewhere' }, { id: 2 }];

    await openDialog('list', 'remove');
    dispatchMouseEvent(await waitFor(() => getField('.checkbox')), 'click');
    await click('Select key path...');
    await click('id');
    await enterInto('input[type="text"]', '1');
    await click('Remove');

    await waitFor(() => getByText('Entry removed from list'));
    expect(params.list).toEqual([{ id: 2 }]);
  });
});

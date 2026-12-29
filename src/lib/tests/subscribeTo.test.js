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
import { Map } from 'immutable';
import ParseApp from '../ParseApp';
import subscribeTo from '../subscribeTo';
import { registerStore } from '../stores/StoreManager';
import { CurrentApp } from '../../context/currentApp';
import { getByText, waitFor } from './domHelpers';

let container;
let root;
let storeCount = 0;
// The page that shows the value of the opened app
let Page;
// Callbacks that answer the requests for the value, by the name of the app
let responses;
// The app and the value with which the page was rendered
let renders;

const createApp = (appName, appId) =>
  new ParseApp({ appName, appId, masterKey: 'masterKey', serverURL: 'http://localhost/parse', supportedPushLocales: [] });

// Requests the value of the opened app and shows it, like the pages of the dashboard do with their data
function Value({ values }) {
  const app = React.useContext(CurrentApp);
  const value = values.data.get('value') ?? 'none';
  renders.push(`${app.name}: ${value}`);
  React.useEffect(() => {
    values.dispatch('FETCH');
  }, [app]);
  return <div>{`Value: ${value}`}</div>;
}

function showPage(app) {
  root.render(
    <CurrentApp.Provider value={app}>
      <Page />
    </CurrentApp.Provider>
  );
}

beforeEach(() => {
  responses = {};
  renders = [];
  // A store can only be registered once and keeps its state, so that every test needs its own store
  const name = `Test${storeCount++}`;
  registerStore(name, (state, { app }) =>
    new Promise(resolve => (responses[app.name] = resolve)).then(value => Map({ value }))
  );
  Page = subscribeTo(name, 'values')(Value);
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
});

describe('subscribeTo', () => {
  describe.each([
    ['another application ID than', 'idB'],
    ['the same application ID as', 'idA'],
  ])('for an app with %s the app that was opened before', (_, appId) => {
    let appA;
    let appB;

    beforeEach(() => {
      appA = createApp('A', 'idA');
      appB = createApp('B', appId);
    });

    it('keeps the data of the app when the app that was opened before answers late', async () => {
      showPage(appA);
      await waitFor(() => expect(responses.A).toBeDefined());
      showPage(appB);
      await waitFor(() => expect(responses.B).toBeDefined());
      responses.B('of B');
      await waitFor(() => getByText('Value: of B'));

      responses.A('of A');
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(container.textContent).toBe('Value: of B');
    });

    it('never provides the data of the app that was opened before', async () => {
      showPage(appA);
      await waitFor(() => expect(responses.A).toBeDefined());
      responses.A('of A');
      await waitFor(() => getByText('Value: of A'));

      showPage(appB);
      await waitFor(() => expect(responses.B).toBeDefined());

      expect(renders).not.toContain('B: of A');
      expect(container.textContent).toBe('Value: none');
    });
  });
});

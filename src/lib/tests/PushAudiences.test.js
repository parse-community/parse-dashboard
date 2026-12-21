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
import { MemoryRouter } from 'react-router';
import Parse from 'parse';
import * as AJAX from '../AJAX';
import ParseApp from '../ParseApp';
import { CurrentApp } from '../../context/currentApp';
import { click, dispatchMouseEvent, enterText, getByText, waitFor } from './domHelpers';

const PushAudiencesIndex = require('../../dashboard/Push/PushAudiencesIndex.react').default;
const PushNew = require('../../dashboard/Push/PushNew.react').default;

// The class _Installation on the server
const installationSchema = {
  className: '_Installation',
  fields: {
    objectId: { type: 'String' },
    appVersion: { type: 'String' },
    badge: { type: 'Number' },
    channels: { type: 'Array' },
    settings: { type: 'Object' },
  },
};
// The query of an audience with only iOS devices
const iosQuery = { deviceType: { $in: ['ios'] } };

let container;
let root;
let app;
let appCount = 0;
// The audiences that were created and the pushes that were sent
let audiences;
let pushes;
// Errors that are thrown while the page renders
let errors;

function handleError(event) {
  event.preventDefault();
  errors.push(event.error.message);
}

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  await new Promise(resolve => setTimeout(resolve));
  // The SDK asks for the schemas with a slash at the end
  const route = path.split('?')[0].replace(/\/$/, '');
  if (route === 'schemas') {
    return { results: [installationSchema] };
  }
  if (route === 'push_audiences') {
    if (method === 'POST') {
      audiences.push({ name: data.name, query: JSON.parse(data.query) });
    }
    return { results: [] };
  }
  if (route === 'classes/_Installation') {
    return { results: [], count: 3 };
  }
  if (route === 'push') {
    pushes.push(data);
    return { result: true };
  }
  throw new Error(`Unexpected request ${method} ${path}`);
}

function openPage(Page, path) {
  root.render(
    <MemoryRouter initialEntries={[`/apps/App/${path}`]}>
      <CurrentApp.Provider value={app}>
        <Page />
      </CurrentApp.Provider>
    </MemoryRouter>
  );
}

async function openDialog() {
  openPage(PushAudiencesIndex, 'push/audiences');
  // The page is loaded once it shows that there are no audiences
  await waitFor(() => getByText('No push audiences to display yet.'));
  await click('Create an audience');
  await waitFor(() => getByText('Create a new audience'));
}

async function selectPlatform() {
  await click('Choose some platforms...');
  // The options are at the end of the page, which can show the platform elsewhere too
  const option = await waitFor(() => {
    const elements = [...document.body.querySelectorAll('*')].filter(
      ({ children, textContent }) =>
        textContent === 'iOS' && [...children].every(child => child.textContent !== 'iOS')
    );
    if (!elements.length) {
      throw new Error('No platform');
    }
    return elements.at(-1);
  });
  dispatchMouseEvent(option, 'click');
}

// The cells with the field, the constraint and the value of the condition with the index
function getCells(condition) {
  const cells = [...document.querySelectorAll('.conditionInput')].slice(3 * condition, 3 * condition + 3);
  if (cells.length < 3) {
    throw new Error(`No condition ${condition}`);
  }
  return cells;
}

function getOptions() {
  const options = [...document.querySelectorAll('[role="option"]')];
  if (!options.length) {
    throw new Error('No options');
  }
  return options;
}

// Selects the option with the text in the dropdown of a cell
async function select(cell, text) {
  dispatchMouseEvent(cell.querySelector('[role="combobox"]'), 'click');
  const option = (await waitFor(getOptions)).find(({ textContent }) => textContent === text);
  if (!option) {
    throw new Error(`No option ${text}`);
  }
  dispatchMouseEvent(option, 'click');
  await waitFor(() => expect(document.querySelector('[role="option"]')).toBeNull());
}

// Adds a condition, and returns its index
async function addCondition(field, constraint = 'exists') {
  const condition = document.querySelectorAll('.conditionInput').length / 3;
  await click(condition ? 'Add another condition' : 'Add a condition');
  await select((await waitFor(() => getCells(condition)))[0], field);
  await select(getCells(condition)[1], constraint);
  return condition;
}

// Enters the value of a condition
async function enterValue(condition, value) {
  const input = await waitFor(() => {
    const element = getCells(condition)[2].querySelector('input');
    if (!element) {
      throw new Error(`No value of condition ${condition}`);
    }
    return element;
  });
  enterText(input, value);
}

function enterName(name) {
  enterText(document.querySelector('[data-modal] input[placeholder="Choose a name..."]'), name);
}

beforeEach(() => {
  audiences = [];
  pushes = [];
  errors = [];
  window.addEventListener('error', handleError);
  // The stores are kept between tests, so that every test needs its own app
  app = new ParseApp({
    appName: 'App',
    appId: `pushApp${appCount++}`,
    masterKey: 'masterKey',
    serverURL: 'http://localhost/parse',
    supportedPushLocales: [],
    serverInfo: { features: { push: { immediatePush: true, pushAudiences: true } } },
  });
  app.hasCheckedForMigraton = true;
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  // The devices that the server can send a push to
  jest.spyOn(AJAX, 'get').mockResolvedValue({ available_devices: ['ios', 'android'] });
  // The sidebar gets the version of the dashboard
  window.fetch = jest.fn().mockResolvedValue({ headers: new Headers() });
  // React warns about the legacy lifecycle methods of these components
  jest.spyOn(console, 'warn').mockImplementation(() => {});
  // jsdom does not implement scrolling
  window.HTMLElement.prototype.scrollIntoView = jest.fn();

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
  window.removeEventListener('error', handleError);
  jest.restoreAllMocks();
});

describe('Push audiences', () => {
  it('opens the dialog to create an audience', async () => {
    await openDialog();

    expect(errors).toEqual([]);
  });

  it('labels a condition without the header of the data browser filter', async () => {
    await openDialog();
    await addCondition('objectId');

    expect(() => getByText('Class')).toThrow();
  });

  it.each([
    ['badge', 'greater than', undefined, '5', { badge: { $gt: 5 } }, 'badge is greater than 5'],
    [
      'objectId',
      'contained in',
      '["a"',
      '["a","b","c"]',
      { objectId: { $in: ['a', 'b', 'c'] } },
      'objectId is any of a, b, or c',
    ],
    [
      'settings',
      'key equals',
      '["a"]',
      '{"theme":"dark"}',
      { 'settings.theme': 'dark' },
      'settings.theme is dark',
    ],
  ])('creates an audience once the condition %s %s has a value', async (...args) => {
    const [field, constraint, invalidValue, value, query, description] = args;
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    const condition = await addCondition(field, constraint);
    if (invalidValue) {
      await enterValue(condition, invalidValue);
    }

    await click('Use this audience');
    await enterValue(condition, value);
    await click('Use this audience');

    await waitFor(() => expect(audiences).toEqual([{ name: 'Fans', query: { ...query, ...iosQuery } }]));
    // The dialog closes once the audience is created, and the page shows the audience
    await waitFor(() => expect(() => getByText('Create a new audience')).toThrow());
    expect(document.body.textContent).toContain(description);
    expect(errors).toEqual([]);
  });

  it('keeps ignoring the case of a regular expression when the field is changed', async () => {
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    const condition = await addCondition('objectId', 'matches regex');
    await enterValue(condition, '^a');

    await select(getCells(condition)[0], 'appVersion');
    await click('Use this audience');

    const query = { appVersion: { $regex: '^a', $options: 'i' }, ...iosQuery };
    await waitFor(() => expect(audiences).toEqual([{ name: 'Fans', query }]));
  });

  it('adds no more conditions than the class has fields', async () => {
    await openDialog();
    const fields = Object.keys(installationSchema.fields);
    for (const field of fields) {
      await addCondition(field);
    }

    await click('Add another condition');

    expect(document.querySelectorAll('.conditionInput')).toHaveLength(3 * fields.length);
    expect(errors).toEqual([]);
  });

  it.each(Object.keys(installationSchema.fields))(
    'offers a value for every constraint of the field %s',
    async field => {
      await openDialog();
      const condition = await addCondition(field);
      const [, constraintCell] = getCells(condition);
      dispatchMouseEvent(constraintCell.querySelector('[role="combobox"]'), 'click');
      const constraints = (await waitFor(getOptions)).map(({ textContent }) => textContent);
      dispatchMouseEvent(getOptions()[0], 'click');

      for (const constraint of constraints) {
        await select(getCells(condition)[1], constraint);

        // The value is a `-` for a constraint without a value
        expect(getCells(condition)[2].childElementCount).toBe(1);
      }
      // Only the data browser supports the constraint
      expect(constraints).not.toContain('unique');
      expect(errors).toEqual([]);
    }
  );
});

describe('Send a push', () => {
  it('sends a push to the devices of an audience that is not saved', async () => {
    openPage(PushNew, 'push/new');
    await click('Create an audience');
    await waitFor(() => getByText('Create a new audience'));
    await selectPlatform();
    await click('Use this audience');
    // The number of devices of the audience is counted
    await waitFor(() => expect(getByText('New Segment').closest('label').textContent).toContain('3'));
    enterText(document.querySelector('textarea'), 'Hello');

    await click('Send push');

    await waitFor(() => expect(pushes).toEqual([expect.objectContaining({ where: iosQuery })]));
  });
});

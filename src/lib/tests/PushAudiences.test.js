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
const { shortInfoBuilder } = require('../PushUtils');

// The fields of the class _Installation that a condition can select
const conditionFields = {
  objectId: { type: 'String' },
  appVersion: { type: 'String' },
  badge: { type: 'Number' },
  channels: { type: 'Array' },
  settings: { type: 'Object' },
  isActive: { type: 'Boolean' },
  lastSeen: { type: 'Date' },
  user: { type: 'Pointer', targetClass: '_User' },
};
// The class _Installation on the server
const installationSchema = {
  className: '_Installation',
  fields: { deviceType: { type: 'String' }, ...conditionFields },
};
// The query of an audience with only iOS devices
const iosQuery = { deviceType: { $in: ['ios'] } };
const userPointer = { __type: 'Pointer', className: '_User', objectId: 'user1' };
// The number of devices by their app version, by their locale in all devices and in an audience with conditions, and of all devices
const sizes = { 1: 7, '1.0': 2 };
const localeSizes = { de: 1, fr: 2 };
const audienceLocaleSizes = { de: 3, fr: 4 };
const size = 3;

let container;
let root;
let app;
let appCount = 0;
// The audiences that were created, the ids of the ones that were deleted, the pushes that were sent, and the
// queries of the counted devices
let audiences;
let deletions;
let pushes;
let counts;
// The number of requests that are not answered yet, also of the previous tests
let pending = 0;
// Callbacks that release the answers that are held back, by route
let held;
// Whether the server refuses to count the devices
let isCountRejected;
// Whether the server refuses to list the audiences, and the error that it answers a new audience with
let isListRejected;
let audienceError;
// The headers of the answer to a push that the page can read, or the error that the server answers with
let pushHeaders;
let pushError;
// Errors that are thrown while the page renders
let errors;

function handleError(event) {
  event.preventDefault();
  errors.push(event.error.message);
}

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  pending++;
  try {
    await new Promise(resolve => setTimeout(resolve));
    // The SDK asks for the schemas with a slash at the end
    const route = path.split('?')[0].replace(/\/$/, '');
    // The answer, or the error of the server, is given when the answer is released
    let result;
    let error;
    try {
      result = answer(method, route, data);
    } catch (e) {
      error = e;
    }
    if (held[route]) {
      await new Promise(resolve => held[route].push(resolve));
    }
    if (error) {
      throw error;
    }
    return result;
  } finally {
    pending--;
  }
}

// Holds back the answers of a route from now on, and returns the callbacks that release them
const hold = route => (held[route] = []);

function answer(method, route, data) {
  if (route === 'schemas') {
    return { results: [installationSchema] };
  }
  if (route === 'push_audiences') {
    if (method === 'POST') {
      if (audienceError) {
        throw audienceError;
      }
      audiences.push({ name: data.name, query: JSON.parse(data.query) });
      return { objectId: `audience${audiences.length}`, createdAt: new Date().toISOString() };
    }
    if (isListRejected) {
      throw new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Server error.');
    }
    return { results: audiences.map((audience, index) => ({ ...audience, objectId: `audience${index + 1}` })) };
  }
  if (method === 'DELETE' && route.startsWith('push_audiences/')) {
    deletions.push(route.split('/')[1]);
    return {};
  }
  if (route === 'classes/_Audience') {
    // The query of an audience is stored as text
    const { objectId } = data.where;
    const audience = audiences.find((_, index) => objectId === `audience${index + 1}`);
    return { results: audience ? [{ objectId, query: JSON.stringify(audience.query) }] : [] };
  }
  if (route === 'classes/_Installation') {
    const where = typeof data.where === 'string' ? JSON.parse(data.where) : data.where;
    counts.push(where);
    if (isCountRejected) {
      throw new Parse.Error(Parse.Error.INVALID_QUERY, 'Regular expression is invalid.');
    }
    // A localized message is sent to the devices of the audience whose locale starts with the locale
    const locale = where.$and
      ?.map(({ localeIdentifier }) => localeIdentifier?.$regex?.match(/^\^\\Q(.+)\\E$/)?.[1])
      .find(Boolean);
    if (locale) {
      const isAudience = Object.keys(where.$and[0]).length > 0;
      return { results: [], count: (isAudience ? audienceLocaleSizes : localeSizes)[locale] ?? 0 };
    }
    return { results: [], count: sizes[where.appVersion] ?? size };
  }
  if (route === 'push') {
    pushes.push(data);
    if (pushError) {
      throw pushError;
    }
    return { result: true, _headers: pushHeaders };
  }
  throw new Error(`Unexpected request ${method} ${route}`);
}

// Waits until every request is answered, also the ones that are sent because of an answer
async function waitForAnswers() {
  let idle = 0;
  await waitFor(() => {
    idle = pending ? 0 : idle + 1;
    if (idle < 3) {
      throw new Error('A request is not answered yet');
    }
  });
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
  await waitFor(() => getByText('No push audiences to display yet.'));
  await waitForAnswers();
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

const getValue = condition => getCells(condition)[2].querySelector('input').value;

const getAudienceSize = () => document.querySelector('.audienceSizeDescription').textContent;

const getShortInfo = () => document.querySelector('.shortInfo').textContent;

function enterName(name) {
  enterText(document.querySelector('[data-modal] input[placeholder="Choose a name..."]'), name);
}

beforeEach(() => {
  audiences = [];
  deletions = [];
  pushes = [];
  counts = [];
  held = {};
  isCountRejected = false;
  isListRejected = false;
  audienceError = undefined;
  pushHeaders = {};
  pushError = undefined;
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
  Object.values(held).flat().forEach(release => release());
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
    ['objectId', 'exists', [], undefined, { objectId: { $exists: true } }, 'objectId is set'],
    ['appVersion', 'equals', [], '1.0', { appVersion: '1.0' }, 'appVersion is 1.0'],
    ['badge', 'greater than', [], '5', { badge: { $gt: 5 } }, 'badge is greater than 5'],
    ['user', 'equals', [], 'user1', { user: userPointer }, 'user is _User:user1'],
    [
      'objectId',
      'contained in',
      ['["a"', '{"a":1}'],
      '["a","b","c"]',
      { objectId: { $in: ['a', 'b', 'c'] } },
      'objectId is any of a, b, or c',
    ],
    [
      'badge',
      'contained in',
      ['["5"]', '[true]'],
      '[5,null]',
      { badge: { $in: [5, null] } },
      'badge is either 5 or null',
    ],
    ['user', 'contained in', ['[5]'], '["user1"]', { user: { $in: ['user1'] } }, 'user is user1'],
    [
      'settings',
      'key exists',
      [],
      'theme',
      { 'settings.theme': { $exists: true } },
      'settings.theme is set',
    ],
    [
      'settings',
      'key equals',
      ['["a"]'],
      '{"tags":["a"],"theme":null}',
      { 'settings.tags': ['a'], 'settings.theme': null },
      'settings.tags is ["a"], settings.theme is null',
    ],
  ])('creates an audience once the condition %s %s has a valid value', async (...args) => {
    const [field, constraint, invalidValues, value, query, description] = args;
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    const condition = await addCondition(field, constraint);
    if (value !== undefined) {
      await waitForAnswers();
      const { length } = counts;
      for (const invalidValue of [undefined, ...invalidValues]) {
        if (invalidValue !== undefined) {
          await enterValue(condition, invalidValue);
          expect(getValue(condition)).toBe(invalidValue);
        }
        expect(getAudienceSize()).toBe('-');
        await click('Use this audience');
      }
      await waitForAnswers();
      expect(counts).toHaveLength(length);
      await enterValue(condition, value);
      expect(getValue(condition)).toBe(value);
    }
    await waitForAnswers();
    expect(counts.at(-1)).toEqual({ ...query, ...iosQuery });
    expect(getAudienceSize()).toBe(`${sizes[value] ?? size}`);

    await click('Use this audience');

    await waitFor(() => expect(audiences).toEqual([{ name: 'Fans', query: { ...query, ...iosQuery } }]));
    // The dialog closes once the audience is created, and the page shows the audience
    await waitFor(() => expect(() => getByText('Create a new audience')).toThrow());
    expect(document.body.textContent).toContain(description);
    expect(errors).toEqual([]);
  });

  it.each([
    ['objectId', 'equals', '5', 'badge', '5', { badge: 5 }],
    ['objectId', 'equals', 'a', 'badge', '', undefined],
    ['objectId', 'equals', 'a', 'user', '', undefined],
    ['objectId', 'contained in', '["a"]', 'appVersion', '["a"]', { appVersion: { $in: ['a'] } }],
    ['objectId', 'contained in', '["5"]', 'badge', '[5]', { badge: { $in: [5] } }],
    ['objectId', 'contained in', '["a"', 'lastSeen', '[]', undefined],
  ])('keeps the value of the condition %s %s %s if the field %s can have it', async (...args) => {
    const [field, constraint, value, newField, newValue, query] = args;
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    const condition = await addCondition(field, constraint);
    await enterValue(condition, value);

    await select(getCells(condition)[0], newField);

    expect(getValue(condition)).toBe(newValue);
    await click('Use this audience');
    await waitForAnswers();
    expect(audiences).toEqual(query ? [{ name: 'Fans', query: { ...query, ...iosQuery } }] : []);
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

  it('shows the size for the last value, also if the size for an earlier value arrives later', async () => {
    await openDialog();
    const condition = await addCondition('appVersion', 'equals');
    await waitForAnswers();
    const heldCounts = hold('classes/_Installation');
    await enterValue(condition, '1');
    await waitFor(() => expect(heldCounts).toHaveLength(1));
    await enterValue(condition, '1.0');
    await waitFor(() => expect(heldCounts).toHaveLength(2));
    // The size of the previous conditions is not shown while the size is counted
    expect(getAudienceSize()).toBe('');

    heldCounts[1]();
    await waitFor(() => expect(getAudienceSize()).toBe(`${sizes['1.0']}`));
    heldCounts[0]();
    await waitForAnswers();

    expect(getAudienceSize()).toBe(`${sizes['1.0']}`);
  });

  it('shows no size if the devices can not be counted', async () => {
    await openDialog();
    const condition = await addCondition('appVersion', 'matches regex');
    jest.spyOn(console, 'error').mockImplementation(() => {});
    isCountRejected = true;
    await enterValue(condition, '(');
    await waitForAnswers();
    expect(getAudienceSize()).toBe('-');

    isCountRejected = false;
    await enterValue(condition, '(1)');
    await waitForAnswers();
    expect(getAudienceSize()).toBe(`${size}`);
  });

  it('offers no condition for the device type, which is selected as a platform', async () => {
    await openDialog();
    const condition = await addCondition('objectId');

    dispatchMouseEvent(getCells(condition)[0].querySelector('[role="combobox"]'), 'click');

    const fields = (await waitFor(getOptions)).map(({ textContent }) => textContent);
    expect(fields).toEqual(Object.keys(conditionFields).sort());
  });

  it('adds no more conditions than there are fields', async () => {
    await openDialog();
    const fields = Object.keys(conditionFields);
    for (const field of fields) {
      await addCondition(field);
    }

    await click('Add another condition');

    expect(document.querySelectorAll('.conditionInput')).toHaveLength(3 * fields.length);
    expect(errors).toEqual([]);
  });

  it.each(Object.keys(conditionFields))(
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

  it('creates an audience with several conditions for one field', async () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    await enterValue(await addCondition('channels', 'contains string'), 'news');
    await enterValue(await addCondition('channels', 'without string'), 'muted');
    await enterValue(await addCondition('channels', 'without number'), '5');
    await waitForAnswers();
    const query = {
      $and: [{ channels: 'news' }, { channels: { $ne: 'muted' } }],
      channels: { $ne: 5 },
      ...iosQuery,
    };
    expect(counts.at(-1)).toEqual(query);

    await click('Use this audience');

    await waitFor(() => expect(audiences).toEqual([{ name: 'Fans', query }]));
    const descriptions = ['channels is news', 'channels is not muted', 'channels is not 5'];
    await waitFor(() => expect(getShortInfo()).toBe(['iOS', ...descriptions].join(', ')));
    await click('more details');
    const conditions = await waitFor(() => [...getByText('INSTALLATION CONDITIONS').parentElement.children]);
    expect(conditions.slice(1).map(({ textContent }) => textContent)).toEqual(descriptions);
    expect(consoleError).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
  });

  it('keeps the dialog open while an audience is saved, and saves it once', async () => {
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    const heldAudiences = hold('push_audiences');
    await click('Use this audience');
    await waitFor(() => expect(heldAudiences).toHaveLength(1));

    await click('Creating audience...');
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(audiences).toHaveLength(1);
    expect(document.querySelector('[data-modal]')).not.toBeNull();
    delete held.push_audiences;
    heldAudiences.forEach(release => release());
    await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());
    await waitFor(() => expect(container.textContent).toContain('Fans'));
  });

  it('shows why the server refuses an audience, and keeps the dialog open', async () => {
    audienceError = new Parse.Error(Parse.Error.OPERATION_FORBIDDEN, 'Permission denied');
    await openDialog();
    await selectPlatform();
    enterName('Fans');

    await click('Use this audience');

    await waitFor(() => getByText('Permission denied'));
    expect(document.querySelector('[data-modal]')).not.toBeNull();
    audienceError = undefined;
    await click('Use this audience');
    await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());
    expect(audiences.map(({ name }) => name)).toEqual(['Fans']);
  });

  it('shows that the audiences can not be loaded', async () => {
    isListRejected = true;

    openPage(PushAudiencesIndex, 'push/audiences');

    await waitFor(() => getByText('Server error.'));
    expect(getByText('The audiences can\'t be loaded')).toBeDefined();
    expect(container.textContent).not.toContain('No push audiences to display yet.');
  });

  it('shows an audience that is created after the audiences can not be loaded', async () => {
    isListRejected = true;
    openPage(PushAudiencesIndex, 'push/audiences');
    await waitFor(() => getByText('Server error.'));
    await waitForAnswers();

    await click('Create an audience');
    await waitFor(() => getByText('Create a new audience'));
    await selectPlatform();
    enterName('Fans');
    await click('Use this audience');

    await waitFor(() => expect(document.querySelector('.colName')?.firstChild.textContent).toBe('Fans'));
    expect(getByText('The audiences can\'t be loaded: Server error.')).toBeDefined();
  });

  it('shows that the audiences can not be loaded again, with the audiences that were loaded before', async () => {
    audiences = [{ name: 'Fans', query: iosQuery }];
    openPage(PushAudiencesIndex, 'push/audiences');
    await waitFor(() => expect(document.querySelector('.colName')?.firstChild.textContent).toBe('Fans'));
    await waitForAnswers();
    openPage(PushNew, 'push/new');
    await waitFor(() => getByText('Choose your recipients.'));
    await waitForAnswers();

    isListRejected = true;
    openPage(PushAudiencesIndex, 'push/audiences');

    await waitFor(() => getByText('The audiences can\'t be loaded: Server error.'));
    expect(document.querySelector('.colName').firstChild.textContent).toBe('Fans');
  });

  it('shows the size of a new audience, and deletes it', async () => {
    await openDialog();
    await selectPlatform();
    enterName('Fans');
    await click('Use this audience');

    await waitFor(() => expect(document.querySelector('.colSize').textContent).toBe(`${size}`));
    dispatchMouseEvent(document.querySelector('.removeIcon'), 'click');
    await waitFor(() => getByText('Delete Audience'));
    await click('Delete');

    await waitFor(() => expect(deletions).toEqual(['audience1']));
    await waitFor(() => getByText('No push audiences to display yet.'));
  });
});

describe('Send a push', () => {
  const getRow = name => getByText(name).closest('label');
  const getRowSize = name => getRow(name).querySelector('.col2').textContent;
  const isSelected = name => getRow(name).querySelector('input').checked;
  const selectRow = name => dispatchMouseEvent(getRow(name).querySelector('input'), 'click');
  // The text next to the button to send a push, with spaces that can break
  const getFooter = () => document.querySelector('[role="alert"]').textContent.replaceAll('\u00a0', ' ').trim();
  const enterMessage = text => enterText(document.querySelector('textarea'), text);

  // Opens the page, and waits until it has loaded its data
  async function openForm(path = 'push/new') {
    openPage(PushNew, path);
    await waitFor(() => getByText('Create an audience'));
    await waitForAnswers();
  }

  async function openNewAudience() {
    await openForm();
    await click('Create an audience');
    await waitFor(() => getByText('Create a new audience'));
    await selectPlatform();
  }

  async function useAudience() {
    await click('Use this audience');
    await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());
  }

  async function sendPush(text) {
    enterMessage(text);
    await click('Send push');
    await waitFor(() => expect(pushes.at(-1)?.data.alert).toBe(text));
    return pushes.at(-1);
  }

  it('sends a push to the devices of an audience that is not saved', async () => {
    await openNewAudience();
    await useAudience();

    expect(isSelected('New Segment')).toBe(true);
    expect((await sendPush('Hello')).where).toEqual(iosQuery);
  });

  it('sends a push to the devices of a new audience that is saved, also before they are counted', async () => {
    await openNewAudience();
    selectRow('Everyone');
    await waitForAnswers();
    await click('Yes');
    enterName('Fans');
    hold('classes/_Installation');
    await useAudience();

    expect(isSelected('Fans')).toBe(true);
    expect(await sendPush('Hello')).toMatchObject({ audience_id: 'audience1', where: iosQuery });
  });

  it('sends a push to the devices of the audience in the URL, also if they can not be counted', async () => {
    audiences = [{ name: 'Fans', query: iosQuery }];
    isCountRejected = true;
    openPage(PushNew, 'push/new?audienceId=audience1');
    await waitFor(() => expect(isSelected('Fans')).toBe(true));

    expect(await sendPush('Hello')).toMatchObject({ audience_id: 'audience1', where: iosQuery });
  });

  it.each([
    ['another origin, which hides the ID of the push', {}],
    ['the same origin', { 'X-Parse-Push-Status-Id': 'push1' }],
  ])('shows that a push was sent to a server with %s', async (_, headers) => {
    pushHeaders = headers;
    await openForm('push/new?audienceId=everyone');

    await sendPush('Hello');

    await waitFor(() => getByText('Sent!'));
    expect(getFooter()).toBe('');
  });

  it('shows that a push with a delivery time was scheduled', async () => {
    app.serverInfo.features.push.scheduledPush = true;
    await openForm('push/new?audienceId=everyone');
    const delivery = getByText('Send immediately?').closest('.field');
    const no = [...delivery.querySelectorAll('*')].find(({ textContent }) => textContent === 'No');
    dispatchMouseEvent(no, 'click');
    await click('Pick a date and time\u2026');
    await click('Set time');

    expect((await sendPush('Hello')).push_time).toEqual(expect.any(String));

    await waitFor(() => getByText('Scheduled!'));
  });

  it('shows why the server refuses a push', async () => {
    pushError = new Parse.Error(Parse.Error.PUSH_MISCONFIGURED, 'Missing push configuration');
    await openForm('push/new?audienceId=everyone');

    await sendPush('Hello');

    await waitFor(() => expect(getFooter()).toBe('Missing push configuration'));
  });

  it('sends a push to every device if everyone is selected after a new audience', async () => {
    await openNewAudience();
    await useAudience();
    await waitForAnswers();

    selectRow('Everyone');

    expect((await sendPush('Hello')).where).toEqual({});
  });

  it('resets the form again after it was reset once', async () => {
    await openForm();
    for (let i = 0; i < 2; i++) {
      selectRow('Everyone');
      await waitFor(() => expect(isSelected('Everyone')).toBe(true));
      enterMessage('Hello');

      await click('Cancel');

      await waitFor(() => expect(isSelected('Everyone')).toBe(false));
      expect(getFooter()).toBe('Your target audience and message can’t be empty.');
    }
  });

  it('sends no push without an audience after the form is reset', async () => {
    await openNewAudience();
    await useAudience();
    await waitForAnswers();
    enterMessage('Hello');

    await click('Cancel');
    await waitFor(() => expect(isSelected('New Segment')).toBe(false));
    enterMessage('Hello');

    await waitFor(() => expect(getFooter()).toBe('Your target audience can’t be empty.'));
    await click('Send push');
    selectRow('New Segment');
    expect((await sendPush('Hello again')).where).toEqual(iosQuery);
    expect(pushes).toHaveLength(1);
    expect(errors).toEqual([]);
  });

  it.each([
    ['a text', '"Hello"'],
    ['a number', '5'],
    ['a boolean', 'true'],
    ['an array', '["Hello"]'],
    ['null', 'null'],
    ['not valid', '{alert}'],
  ])('sends no push with a JSON message that is %s', async (_, message) => {
    await openForm('push/new?audienceId=everyone');
    await click('JSON');
    enterMessage(message);

    await waitFor(() => expect(getFooter()).toBe('Your message is not a valid JSON object.'));
    await click('Send push');
    enterMessage('{"alert":"Hello"}');
    await waitFor(() => expect(getFooter()).toBe('It will be sent immediately.'));
    await click('Send push');
    await waitFor(() => expect(pushes).toHaveLength(1));
    expect(pushes[0].data).toEqual({ alert: 'Hello' });
    expect(errors).toEqual([]);
  });

  it('sends the next push to the new conditions of an audience that is edited while a push is sent', async () => {
    await openNewAudience();
    await enterValue(await addCondition('appVersion', 'equals'), '1');
    await useAudience();
    const heldPushes = hold('push');
    expect((await sendPush('Hello')).where).toEqual({ appVersion: '1', ...iosQuery });

    await click('Edit audience');
    await waitFor(() => expect(getValue(0)).toBe('1'));
    await enterValue(0, '1.0');
    await useAudience();
    await waitFor(() => expect(getRowSize('New Segment')).toBe(`${sizes['1.0']}`));
    delete held.push;
    heldPushes.forEach(release => release());
    await waitForAnswers();

    expect((await sendPush('Hello again')).where).toEqual({ appVersion: '1.0', ...iosQuery });
  });

  it('counts the devices of an audience again after it is edited', async () => {
    await openNewAudience();
    await enterValue(await addCondition('appVersion', 'equals'), '1');
    await useAudience();
    await waitFor(() => expect(getRowSize('New Segment')).toBe(`${sizes['1']}`));

    await click('Edit audience');
    await waitFor(() => expect(getValue(0)).toBe('1'));
    await enterValue(0, '1.0');
    await useAudience();

    await waitFor(() => expect(getRowSize('New Segment')).toBe(`${sizes['1.0']}`));
  });

  it('does not claim that a push is sent to one device', async () => {
    await openNewAudience();
    hold('classes/_Installation');

    await useAudience();
    enterMessage('Hello');

    await waitFor(() => expect(getFooter()).toBe('It will be sent immediately.'));
  });

  it.each([
    ['the audiences arrive before the new audience is saved', [0, 1]],
    ['the new audience is saved before the audiences arrive', [1, 0]],
  ])('saves an audience that is created while the audiences load, if %s', async (_, order) => {
    audiences = [{ name: 'Old', query: iosQuery }];
    const heldAudiences = hold('push_audiences');
    openPage(PushNew, 'push/new');
    await click('Create an audience');
    await waitFor(() => getByText('Create a new audience'));
    await selectPlatform();
    await click('Yes');
    enterName('Fans');

    await click('Use this audience');
    await waitFor(() => expect(heldAudiences).toHaveLength(2));
    delete held.push_audiences;
    for (const index of order) {
      heldAudiences[index]();
      await new Promise(resolve => setTimeout(resolve, 20));
    }

    await waitFor(() => expect(document.querySelector('[data-modal]')).toBeNull());
    await waitFor(() => expect(isSelected('Fans')).toBe(true));
    expect(getRow('Old')).not.toBeNull();
    expect(audiences).toHaveLength(2);
    expect(errors).toEqual([]);
  });

  it('shows the error of the server instead of a blank page if the server can not be reached', async () => {
    app.serverInfo = { error: 'unable to connect to server', features: {}, parseServerVersion: 'unknown' };

    openPage(PushNew, 'push/new');

    await waitFor(() => getByText('unable to connect to server'));
    expect(getByText('Reload')).toBeDefined();
    expect(errors).toEqual([]);
  });

  it('shows that the audiences can not be loaded, and sends a push to every device', async () => {
    isListRejected = true;

    openPage(PushNew, 'push/new');

    await waitFor(() => getByText('The audiences can\'t be loaded: Server error.'));
    // The loading animation over the list of audiences is hidden
    expect(getRow('Everyone').closest('.loaderContainer').querySelector('.loaderParent').className).not.toContain('visible');
    selectRow('Everyone');
    expect((await sendPush('Hello')).where).toEqual({});
  });

  describe('with localized messages', () => {
    beforeEach(() => {
      app.serverInfo.features.push.localization = true;
      app.supportedPushLocales = ['de', 'fr'];
      jest.spyOn(AJAX, 'abortableGet');
    });

    // Turns localization on or off
    const toggleLocalization = () =>
      dispatchMouseEvent(getByText('Localize your message?').closest('.field').querySelector('.switch'), 'click');

    async function addLocalizedMessage(text, path = 'push/new?audienceId=everyone') {
      await openForm(path);
      toggleLocalization();
      await click('Add a Localization');
      const input = await waitFor(() => {
        const element = document.querySelector('textarea[placeholder="Type your localized message\u2026"]');
        expect(element).not.toBeNull();
        return element;
      });
      enterText(input, text);
    }

    it('shows the number of devices for the locale of a message', async () => {
      await addLocalizedMessage('Hallo');

      await waitFor(() => getByText(`${localeSizes.de} device`));
      // Only the locale of the message is counted
      expect(counts.filter(where => where.$and)).toEqual([{ $and: [{}, { localeIdentifier: { $regex: '^\\Qde\\E' } }] }]);
      expect(AJAX.abortableGet).not.toHaveBeenCalled();
    });

    it('shows the number of devices for each locale if the devices of an earlier message are counted last', async () => {
      await openForm('push/new?audienceId=everyone');
      toggleLocalization();
      hold('classes/_Installation');
      await click('Add a Localization');
      await waitFor(() => expect(held['classes/_Installation']).toHaveLength(1));
      const [answerFirst] = held['classes/_Installation'].splice(0);

      await click('Add a Localization');
      await waitFor(() => expect(held['classes/_Installation']).toHaveLength(2));
      held['classes/_Installation'].splice(0).forEach(answer => answer());
      await waitFor(() => getByText(`${localeSizes.fr} devices`));
      answerFirst();
      await waitForAnswers();

      expect(getByText(`${localeSizes.de} device`)).toBeDefined();
      expect(getByText(`${localeSizes.fr} devices`)).toBeDefined();
    });

    it('shows no number of devices for the locale of a message if no audience is selected', async () => {
      await addLocalizedMessage('Hallo', 'push/new');

      await waitForAnswers();
      expect(document.body.textContent).not.toMatch(/\d+ devices?/);
      expect(counts.some(where => where.$and)).toBe(false);
    });

    it('shows no number of devices for the locale of a message if they can not be counted', async () => {
      isCountRejected = true;

      await addLocalizedMessage('Hallo');

      await waitFor(() => expect(counts.some(where => where.$and)).toBe(true));
      await waitForAnswers();
      expect(document.body.textContent).not.toMatch(/\d+ devices?/);
    });

    it('shows the number of devices for a locale if an earlier count of it fails last', async () => {
      await openForm('push/new?audienceId=everyone');
      toggleLocalization();
      hold('classes/_Installation');
      isCountRejected = true;
      await click('Add a Localization');
      await waitFor(() => expect(held['classes/_Installation']).toHaveLength(1));
      const [answerFirst] = held['classes/_Installation'].splice(0);
      isCountRejected = false;
      await click('Add a Localization');
      await waitFor(() => expect(held['classes/_Installation']).toHaveLength(2));
      held['classes/_Installation'].splice(0).forEach(answer => answer());
      await waitFor(() => getByText(`${localeSizes.fr} devices`));

      answerFirst();
      await waitForAnswers();

      expect(getByText(`${localeSizes.de} device`)).toBeDefined();
    });

    it('shows the number of devices of a selected audience for the locale of a message', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      await addLocalizedMessage('Hallo');
      await waitFor(() => getByText(`${localeSizes.de} device`));
      hold('classes/_Installation');

      selectRow('Germans');

      // The number of devices of the audience before isn't shown
      await waitFor(() => expect(document.querySelector('.localedeviceCount')).toBeNull());
      const answers = held['classes/_Installation'];
      delete held['classes/_Installation'];
      answers.forEach(answer => answer());
      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));
    });

    it('shows the number of devices for the locale of a message that is added before the audiences are loaded', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      hold('push_audiences');
      openPage(PushNew, 'push/new?audienceId=audience1');
      await waitFor(() => getByText('Localize your message?'));
      toggleLocalization();
      await click('Add a Localization');
      await waitFor(() => expect(document.querySelector('textarea[placeholder="Type your localized message\u2026"]')).not.toBeNull());

      const answers = held.push_audiences;
      delete held.push_audiences;
      answers.forEach(answer => answer());

      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));
    });

    it('shows the number of devices of an audience that is selected before the audiences are loaded', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      hold('push_audiences');
      openPage(PushNew, 'push/new?audienceId=audience1');
      await waitFor(() => getByText('Localize your message?'));
      toggleLocalization();
      await click('Add a Localization');
      selectRow('Everyone');
      await waitFor(() => getByText(`${localeSizes.de} device`));

      const answers = held.push_audiences;
      delete held.push_audiences;
      answers.forEach(answer => answer());
      await waitFor(() => getByText('Germans'));
      await waitForAnswers();

      expect(getByText(`${localeSizes.de} device`)).toBeDefined();
    });

    it('shows the number of devices of the audience of the form after the form is reset', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      await addLocalizedMessage('Hallo');
      await waitFor(() => getByText(`${localeSizes.de} device`));
      selectRow('Germans');
      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));

      await click('Cancel');
      await waitFor(() => expect(isSelected('Everyone')).toBe(true));
      toggleLocalization();
      await waitForAnswers();

      expect(document.querySelector('.localedeviceCount').textContent).toBe(`${localeSizes.de} device`);
    });

    it('shows no number of devices for the locale of a message if they can not be counted again', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      await addLocalizedMessage('Hallo');
      await waitFor(() => getByText(`${localeSizes.de} device`));
      selectRow('Germans');
      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));

      isCountRejected = true;
      selectRow('Everyone');
      await waitForAnswers();

      expect(document.querySelector('.localedeviceCount')).toBeNull();
    });

    it('shows the number of devices of the audience that the form is reset to', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      await openForm('push/new?audienceId=everyone');
      selectRow('Germans');
      toggleLocalization();
      await click('Add a Localization');
      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));

      await click('Cancel');
      await waitFor(() => expect(isSelected('Everyone')).toBe(true));
      toggleLocalization();

      await waitFor(() => getByText(`${localeSizes.de} device`));
    });

    it('shows the number of devices of the audience of the form if another audience is chosen while a push is sent', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      await addLocalizedMessage('Hallo');
      await waitFor(() => getByText(`${localeSizes.de} device`));
      enterMessage('Hello');
      hold('push');
      await click('Send push');
      await waitFor(() => expect(held.push).toHaveLength(1));

      selectRow('Germans');
      const germansQuery = { $and: [{ localeIdentifier: 'de-DE' }, { localeIdentifier: { $regex: '^\\Qde\\E' } }] };
      await waitFor(() => expect(counts).toContainEqual(germansQuery));
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(isSelected('Germans')).toBe(false);
      expect(document.querySelector('.localedeviceCount').textContent).toBe(`${localeSizes.de} device`);
      const answers = held.push;
      delete held.push;
      answers.forEach(answer => answer());
    });

    it('shows no number of devices of an audience that was selected before', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];
      await openForm('push/new?audienceId=everyone');
      toggleLocalization();
      hold('classes/_Installation');
      await click('Add a Localization');
      await waitFor(() => expect(held['classes/_Installation']).toHaveLength(1));
      const [answerEveryone] = held['classes/_Installation'].splice(0);

      selectRow('Germans');
      await waitFor(() => expect(held['classes/_Installation'].length).toBeGreaterThan(0));
      const answers = held['classes/_Installation'];
      delete held['classes/_Installation'];
      answers.forEach(answer => answer());
      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));
      answerEveryone();
      await waitForAnswers();

      expect(getByText(`${audienceLocaleSizes.de} devices`)).toBeDefined();
    });

    it('shows the number of devices of an audience with a locale for the locale of a message', async () => {
      audiences = [{ name: 'Germans', query: { localeIdentifier: 'de-DE' } }];

      await addLocalizedMessage('Hallo', 'push/new?audienceId=audience1');

      await waitFor(() => getByText(`${audienceLocaleSizes.de} devices`));
      expect(counts).toContainEqual({
        $and: [{ localeIdentifier: 'de-DE' }, { localeIdentifier: { $regex: '^\\Qde\\E' } }],
      });
    });

    it('sends a localized message', async () => {
      await addLocalizedMessage('Hallo');

      expect((await sendPush('Hello')).data).toEqual({ alert: 'Hello', 'alert-de': 'Hallo' });
    });

    it('sends a JSON message with the badge and a localized message', async () => {
      await addLocalizedMessage('Hallo');
      await click('JSON');
      enterMessage('{"alert":"Hello"}');
      dispatchMouseEvent(getByText('Increment the app badge?').closest('.field').querySelector('.switch'), 'click');

      await click('Send push');

      await waitFor(() => expect(pushes).toHaveLength(1));
      expect(pushes[0].data).toEqual({ alert: 'Hello', badge: 'Increment', 'alert-de': 'Hallo' });
    });

    // The locales and the texts of the localized messages that the form shows
    const getLocalizedMessages = () =>
      [...document.querySelectorAll('textarea[placeholder="Type your localized message\u2026"]')].map(input => {
        const field = input.closest('.field').nextElementSibling;
        return [field.querySelector('[role="combobox"]').textContent, input.value];
      });

    async function addAnotherLocalizedMessage(text) {
      const count = getLocalizedMessages().length;
      await click('Add a Localization');
      await waitFor(() => expect(getLocalizedMessages()).toHaveLength(count + 1));
      const inputs = document.querySelectorAll('textarea[placeholder="Type your localized message\u2026"]');
      enterText(inputs[inputs.length - 1], text);
    }

    it('sends the localized message that the form shows after another one is removed', async () => {
      await addLocalizedMessage('Hallo');
      await addAnotherLocalizedMessage('Bonjour');

      dispatchMouseEvent(document.querySelectorAll('.localeRemoveButton')[0] ?? getByText('REMOVE'), 'click');

      await waitFor(() => expect(getLocalizedMessages()).toEqual([['fr', 'Bonjour']]));
      expect((await sendPush('Hello')).data).toEqual({ alert: 'Hello', 'alert-fr': 'Bonjour' });
    });

    it('shows and sends a localized message again after localization is turned off and on', async () => {
      await addLocalizedMessage('Hallo');

      toggleLocalization();
      await waitFor(() => expect(getLocalizedMessages()).toEqual([]));
      toggleLocalization();

      await waitFor(() => expect(getLocalizedMessages()).toHaveLength(1));
      expect(getLocalizedMessages()).toEqual([['de', 'Hallo']]);
      expect((await sendPush('Hello')).data).toEqual({ alert: 'Hello', 'alert-de': 'Hallo' });
    });

    it('shows no text of a removed localized message if its locale is added again', async () => {
      await addLocalizedMessage('Hallo');
      await click('REMOVE');

      await click('Add a Localization');

      await waitFor(() => expect(getLocalizedMessages()).toEqual([['de', '']]));
    });

    it('keeps the other locales available after the locale of a message is changed', async () => {
      app.supportedPushLocales = ['de', 'es', 'fr', 'it'];
      await addLocalizedMessage('Hallo');
      const localeField = getByText('Which locale are you targeting?').closest('.field');

      await select(localeField, 'fr');

      await waitFor(() => expect(getLocalizedMessages()).toEqual([['fr', 'Hallo']]));
      dispatchMouseEvent(localeField.querySelector('[role="combobox"]'), 'click');
      const locales = (await waitFor(getOptions)).map(({ textContent }) => textContent);
      expect(locales).toEqual(['de', 'es', 'fr', 'it']);
    });

    it.each([
      ['removed', () => click('REMOVE')],
      ['turned off', toggleLocalization],
    ])('sends no localized message that is %s', async (_, remove) => {
      await addLocalizedMessage('Hallo');

      await remove();

      expect((await sendPush('Hello')).data).toEqual({ alert: 'Hello' });
    });

    it('accepts no localized message with only spaces', async () => {
      await addLocalizedMessage('Hallo');
      await addAnotherLocalizedMessage('  ');
      enterMessage('Hello');

      await waitFor(() => expect(getFooter()).toBe('Your message for fr locale can’t be empty.'));
    });

    // Changes the text of the first localized message
    const enterLocalizedText = text =>
      enterText(document.querySelector('textarea[placeholder="Type your localized message\u2026"]'), text);

    it('sends no push without the text of a localized message after the form is reset', async () => {
      await addLocalizedMessage('Hallo');
      await click('Cancel');
      await waitFor(() => expect(getLocalizedMessages()).toEqual([]));
      toggleLocalization();
      await waitFor(() => expect(getLocalizedMessages()).toEqual([['de', '']]));
      enterMessage('Hello');

      await waitFor(() => expect(getFooter()).toBe('Your message for de locale can’t be empty.'));
      await click('Send push');
      enterLocalizedText('Hallo');
      expect((await sendPush('Hello again')).data).toEqual({ alert: 'Hello again', 'alert-de': 'Hallo' });
      expect(pushes).toHaveLength(1);
    });

    it('sends the localized message that the form shows after its text is edited while a push is sent', async () => {
      await addLocalizedMessage('Hallo');
      const heldPushes = hold('push');
      await sendPush('Hello');

      enterLocalizedText('');
      delete held.push;
      heldPushes.forEach(release => release());
      await waitFor(() => getByText('Sent!'));

      expect(getLocalizedMessages()).toEqual([['de', 'Hallo']]);
      expect((await sendPush('Hello again')).data).toEqual({ alert: 'Hello again', 'alert-de': 'Hallo' });
    });

    // Chooses the next locale of the first localized message with the keyboard
    async function chooseNextLocale() {
      const dropdown = document.querySelector('[role="combobox"]');
      for (const key of ['Enter', 'ArrowDown', 'Enter']) {
        dropdown.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
        await new Promise(resolve => setTimeout(resolve));
      }
    }

    it.each([
      ['moved to another locale', chooseNextLocale, [['fr', 'Hallo']]],
      ['removed', () => click('REMOVE'), []],
      ['added', () => click('Add a Localization'), [['de', 'Hallo'], ['fr', '']]],
    ])('changes no localized message if one is %s while a push is sent', async (_, change, messages) => {
      await addLocalizedMessage('Hallo');
      const heldPushes = hold('push');
      await sendPush('Hello');

      await change();
      await new Promise(resolve => setTimeout(resolve, 50));

      expect(getLocalizedMessages()).toEqual([['de', 'Hallo']]);
      // The same change is possible once the push is sent
      delete held.push;
      heldPushes.forEach(release => release());
      await waitFor(() => getByText('Sent!'));
      await change();
      await waitFor(() => expect(getLocalizedMessages()).toEqual(messages));
    });

    it('removes a localized message after the server refuses a push', async () => {
      pushError = new Parse.Error(Parse.Error.PUSH_MISCONFIGURED, 'Missing push configuration');
      await addLocalizedMessage('Hallo');
      await sendPush('Hello');
      await waitFor(() => expect(getFooter()).toBe('Missing push configuration'));

      await click('REMOVE');

      await waitFor(() => expect(getLocalizedMessages()).toEqual([]));
    });
  });

  it('keeps the dialog open while an audience is saved, and saves it once', async () => {
    await openNewAudience();
    await click('Yes');
    enterName('Fans');
    const heldAudiences = hold('push_audiences');
    await click('Use this audience');
    await waitFor(() => expect(heldAudiences).toHaveLength(1));

    await click('Creating audience...');
    const buttons = [...document.querySelectorAll('[data-modal] button')];
    dispatchMouseEvent(buttons.find(({ textContent }) => textContent === 'Cancel'), 'click');
    await new Promise(resolve => setTimeout(resolve, 50));

    expect(audiences).toHaveLength(1);
    expect(document.querySelector('[data-modal]')).not.toBeNull();
    heldAudiences.forEach(release => release());
    await waitFor(() => expect(isSelected('Fans')).toBe(true));
  });
});

describe('The description of an audience', () => {
  it.each([
    [{ version: { $nin: ['1', '2'] } }, 'version is not 1 or 2'],
    [{ version: { $all: ['1', '2'] } }, 'version is both 1 and 2'],
    [{ tags: { $all: ['1', '2', '3'] } }, 'tags contains all of 1, 2, and 3'],
    [{ version: { $in: '1' } }, 'version constraint is malformed ($in operator requires an array)'],
    [{ version: { $in: ['1', null] } }, 'version is either 1 or null'],
    [{ tags: { $in: [] } }, 'tags contains []'],
    [{ 'settings.theme': { $ne: null } }, 'settings.theme is not null'],
    [{ 'settings.theme': { dark: true } }, 'settings.theme is {"dark":true}'],
    [{ 'settings.theme': {} }, 'settings.theme is {}'],
    [
      { tags: '1', $and: [{ tags: { $ne: '2' } }, { tags: { $ne: '3' }, version: { $exists: true } }] },
      'tags is 1, tags is not 2, tags is not 3, version is set',
    ],
    [{ $and: [{ version: '1' }, { $and: [{ version: { $ne: null } }] }] }, 'version is 1, version is not null'],
    [{ $and: [null, { version: { $gt: { __type: 'Date' } } }] }, 'version is greater than {"__type":"Date"}'],
  ])('describes the query %j', (query, description) => {
    const schema = { version: { type: 'String' }, tags: { type: 'Array' } };

    expect(shortInfoBuilder({ ...iosQuery, ...query }, schema).trim()).toBe(`iOS, ${description}`);
  });
});

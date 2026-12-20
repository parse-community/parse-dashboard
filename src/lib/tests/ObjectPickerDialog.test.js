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
import { Map } from 'immutable';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import Parse from 'parse';
import ParseApp from '../ParseApp';
import { CurrentApp } from '../../context/currentApp';

// Dragging column headers is not tested here, and Jest can't load these ESM-only packages
jest.mock('react-dnd', () => ({
  DndProvider: ({ children }) => children,
  useDrag: () => [{}, () => {}],
  useDrop: () => [{}, () => {}],
}));
jest.mock('react-dnd-html5-backend', () => ({ HTML5Backend: {} }));

const ObjectPickerDialog = require('../../dashboard/Data/Browser/ObjectPickerDialog.react').default;

const app = new ParseApp({
  appName: 'App',
  appId: 'appId',
  masterKey: 'masterKey',
  serverURL: 'http://localhost/parse',
  supportedPushLocales: [],
  serverInfo: { features: { schemas: {} } },
});

const fields = {
  objectId: { type: 'String' },
  name: { type: 'String' },
  count: { type: 'Number' },
  next: { type: 'Pointer', targetClass: 'Item' },
};
const schema = { data: Map({ classes: Map({ Item: Map(fields) }) }) };

const rows = ['A', 'B', 'C'].map((name, index) => ({
  objectId: `id${name}`,
  name,
  count: 10 + index,
  next: { __type: 'Pointer', className: 'Item', objectId: `next${name}` },
}));

// Answers the requests of the Parse SDK like Parse Server does
async function request(method, path, data) {
  switch (path) {
    case 'schemas':
    case 'schemas/':
      return { results: [{ className: 'Item', fields }] };
    case 'classes/Item':
      // A is the only object in the relation
      return { results: rows.slice(0, data.where.$relatedTo ? 1 : data.limit) };
    default:
      return { results: [], params: {} };
  }
}

let container;
let root;
let errors;
let onConfirm;

// Remembers errors that are thrown in event handlers
function handleError(event) {
  event.preventDefault();
  errors.push(event.error.message);
}

function getByText(text) {
  return [...document.body.querySelectorAll('*')].find(
    ({ childElementCount, textContent }) => childElementCount === 0 && textContent === text
  );
}

function getCheckbox(index) {
  return document.querySelectorAll('.tableRow input[type="checkbox"]')[index];
}

async function dispatchMouseEvent(element, type, options) {
  await act(async () => {
    element.dispatchEvent(
      new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...options })
    );
  });
}

// Holds back the objects until the returned function is called
function holdBackObjects() {
  let respond;
  const response = new Promise(resolve => (respond = resolve));
  Parse.CoreManager.getRESTController().request.mockImplementation(async (method, path, data) => {
    if (path === 'classes/Item') {
      await response;
    }
    return request(method, path, data);
  });
  return respond;
}

async function renderPicker(props) {
  await act(async () => {
    root.render(
      <MemoryRouter>
        <CurrentApp.Provider value={app}>
          <ObjectPickerDialog
            schema={schema}
            column={{ name: 'item', type: 'Pointer', targetClass: 'Item' }}
            className="Item"
            limit={2}
            useMasterKey
            onConfirm={onConfirm}
            onCancel={() => {}}
            {...props}
          />
        </CurrentApp.Provider>
      </MemoryRouter>
    );
  });
}

async function renderRelationPicker() {
  const relation = new Parse.Relation(new Parse.Object('Item', { id: 'idD' }), 'items');
  relation.targetClassName = 'Item';
  await renderPicker({ column: { name: 'items', type: 'Relation', targetClass: 'Item' }, relation });
}

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  errors = [];
  onConfirm = jest.fn();
  window.addEventListener('error', handleError);
  jest.spyOn(Parse.CoreManager.getRESTController(), 'request').mockImplementation(request);
  // jsdom does not implement scrolling
  window.HTMLElement.prototype.scrollIntoView = jest.fn();
  // React warns about the legacy lifecycle methods of these components
  jest.spyOn(console, 'warn').mockImplementation(() => {});

  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  window.removeEventListener('error', handleError);
  window.localStorage.clear();
  jest.restoreAllMocks();
});

describe('ObjectPickerDialog', () => {
  it('shows the objects of the target class', async () => {
    const consoleError = jest.spyOn(console, 'error');

    await renderPicker();

    expect(document.querySelectorAll('.tableRow')).toHaveLength(2);
    expect(getByText('A')).toBeDefined();
    expect(getByText('B')).toBeDefined();
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('shows the row numbers', async () => {
    window.localStorage.setItem('browserShowRowNumber', 'true');

    await renderPicker();

    expect(getByText('1')).toBeDefined();
    expect(getByText('2')).toBeDefined();
  });

  it('returns the object whose checkbox is clicked', async () => {
    await renderPicker();

    await dispatchMouseEvent(getCheckbox(1), 'click');
    await dispatchMouseEvent(getByText('Save Pointer'), 'click');

    expect(onConfirm).toHaveBeenCalledWith(['idB'], undefined);
  });

  it.each([
    ['the mouse is over a row', () => getByText('A'), 'mouseover', {}],
    ['the mouse is over a checkbox', () => getCheckbox(0), 'mouseover', {}],
    ['the mouse button is pressed on a checkbox', () => getCheckbox(0), 'mousedown', {}],
    ['a cell is clicked', () => getByText('A'), 'click', {}],
    ['a pointer is clicked with the command key', () => getByText('nextA'), 'click', { metaKey: true }],
  ])('does not fail if %s', async (_, getElement, type, options) => {
    await renderPicker();

    await dispatchMouseEvent(getElement(), type, options);

    expect(errors).toEqual([]);
  });

  it.each(['A', '10', 'nextA', 'idA'])('only offers to filter in the context menu of %s', async text => {
    await renderPicker();

    await dispatchMouseEvent(getByText(text), 'contextmenu');

    expect(getByText('Set filter')).toBeDefined();
    expect(getByText('Related records')).toBeUndefined();
  });

  it('returns only the objects that are not in the relation yet', async () => {
    await renderRelationPicker();

    await dispatchMouseEvent(getCheckbox(1), 'click');
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    expect(onConfirm).toHaveBeenCalledWith(['idB'], []);
  });

  it.each([
    ['sorted', () => dispatchMouseEvent(getByText('name'), 'click')],
    ['refreshed', () => dispatchMouseEvent(getByText('Refresh'), 'click')],
    [
      'filtered',
      async () => {
        await dispatchMouseEvent(getByText('A'), 'contextmenu');
        await dispatchMouseEvent(getByText('Set filter'), 'mouseover');
        await dispatchMouseEvent(getByText('name exists'), 'click');
      },
    ],
  ])('keeps the objects of a relation that is saved while the table is %s', async (_, reload) => {
    await renderRelationPicker();
    holdBackObjects();

    await reload();
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    expect(onConfirm).toHaveBeenCalledWith([], []);
  });

  it('keeps an object that is picked while the table is sorted', async () => {
    await renderPicker({ pointerId: 'idA' });
    const respond = holdBackObjects();

    await dispatchMouseEvent(getByText('name'), 'click');
    await dispatchMouseEvent(getCheckbox(1), 'click');
    await act(async () => respond());
    await dispatchMouseEvent(getByText('Save Pointer'), 'click');

    expect(onConfirm).toHaveBeenCalledWith(['idB'], undefined);
  });

  it('keeps the pointer if it is saved before the objects arrive', async () => {
    holdBackObjects();
    await renderPicker({ pointerId: 'idA' });

    await dispatchMouseEvent(getByText('Save Pointer'), 'click');

    expect(document.querySelector('input[type="text"]').value).toBe('idA');
    expect(onConfirm).toHaveBeenCalledWith(['idA'], undefined);
  });

  it('can be closed before the objects arrive', async () => {
    const respond = holdBackObjects();
    await renderPicker();

    await act(async () => root.render(null));
    await act(async () => respond());

    // Jest fails the test if the dialog throws an error
    await new Promise(resolve => setTimeout(resolve));
  });
});

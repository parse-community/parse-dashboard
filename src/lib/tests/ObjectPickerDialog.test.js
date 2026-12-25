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
import { enterText } from './domHelpers';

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
    case 'classes/Item': {
      const { objectId, name, $relatedTo } = data.where;
      const results = rows.filter(
        row =>
          (!$relatedTo || related.includes(row.name)) &&
          (!objectId?.$in || objectId.$in.includes(row.objectId)) &&
          (typeof name !== 'string' || name === row.name)
      );
      const skip = data.skip || 0;
      return data.count
        ? { results: [], count: results.length }
        : { results: results.slice(skip, skip + data.limit) };
    }
    default:
      return { results: [], params: {} };
  }
}

let container;
let root;
// The names of the objects in the relation
let related;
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

async function renderRelationPicker(props) {
  const relation = new Parse.Relation(new Parse.Object('Item', { id: 'idD' }), 'items');
  relation.targetClassName = 'Item';
  await renderPicker({
    column: { name: 'items', type: 'Relation', targetClass: 'Item' },
    relation,
    ...props,
  });
}

// The names of the listed objects whose checkbox is ticked or not
function getListedObjects() {
  return [...document.querySelectorAll('.tableRow')].map(
    row => `${row.textContent.match(/id(\w)/)[1]} ${row.querySelector('input').checked}`
  );
}

function getIdField() {
  return document.querySelector('input[placeholder^="ox0QZFl7eg"]');
}

// Clicks into the field with the IDs, enters a text if there is one, and leaves the field
async function editIds(text) {
  const input = getIdField();
  await act(async () => input.focus());
  if (text !== undefined) {
    await act(async () => enterText(input, text));
  }
  await act(async () => input.blur());
}

async function setFilter(name) {
  await dispatchMouseEvent(getByText(name), 'contextmenu');
  await dispatchMouseEvent(getByText('Set filter'), 'mouseover');
  await dispatchMouseEvent(getByText(`name equals ${name}`), 'click');
}

beforeEach(() => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  errors = [];
  related = ['A'];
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

    expect(getIdField().value).toBe('idA');
    expect(onConfirm).toHaveBeenCalledWith(['idA'], undefined);
  });

  it('focuses the field for the ID of a pointer, so that an ID can be pasted', async () => {
    await renderPicker();

    expect(document.activeElement).toBe(getIdField());
  });

  it('keeps a pointer with an ID of any length if the field for the ID is left', async () => {
    await renderPicker({ pointerId: 'idA' });

    await editIds();
    await dispatchMouseEvent(getByText('Save Pointer'), 'click');

    expect(onConfirm).toHaveBeenCalledWith(['idA'], undefined);
  });

  it.each([
    ['the field for the IDs is left', undefined, [], []],
    ['IDs are entered', 'idA, idB,idC ,', ['idB', 'idC'], []],
    ['all IDs are removed', '', [], ['idA']],
  ])('returns the changes of a relation if %s', async (_, text, added, removed) => {
    await renderRelationPicker();

    await editIds(text);
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    const [[newIds, removedObjects]] = onConfirm.mock.calls;
    expect(newIds).toEqual(added);
    expect(removedObjects.map(({ id }) => id)).toEqual(removed);
  });

  it('lists the objects in pages and keeps the selection', async () => {
    await renderRelationPicker();
    expect(getListedObjects()).toEqual(['A true', 'B false']);
    await dispatchMouseEvent(getCheckbox(1), 'click');

    await dispatchMouseEvent(getByText('⮕'), 'click');
    expect(getListedObjects()).toEqual(['C false']);
    await dispatchMouseEvent(getCheckbox(0), 'click');
    await dispatchMouseEvent(getByText('⬅︎'), 'click');
    expect(getListedObjects()).toEqual(['A true', 'B true']);
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    expect(onConfirm).toHaveBeenCalledWith(['idB', 'idC'], []);
  });

  it('goes to the first page if a filter is set', async () => {
    await renderPicker();
    await dispatchMouseEvent(getByText('⮕'), 'click');

    await setFilter('C');

    expect(getListedObjects()).toEqual(['C false']);
  });

  it('selects the listed objects that are in a large relation', async () => {
    related = ['A', 'C'];
    await renderRelationPicker({ limit: 1 });
    expect(getListedObjects()).toEqual(['A true']);

    await dispatchMouseEvent(getByText('⮕'), 'click');
    expect(getListedObjects()).toEqual(['B false']);
    await dispatchMouseEvent(getByText('⮕'), 'click');
    expect(getListedObjects()).toEqual(['C true']);
    await dispatchMouseEvent(getCheckbox(0), 'click');
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    const [[added, removed]] = onConfirm.mock.calls;
    expect(added).toEqual([]);
    expect(removed.map(({ id }) => id)).toEqual(['idC']);
  });

  it('lists the objects once it is known which of them are in a large relation', async () => {
    related = ['A', 'C'];
    await renderRelationPicker({ limit: 2 });
    const { request: send } = Parse.CoreManager.getRESTController();
    let respond;
    send.mockImplementation(async (method, path, data) => {
      if (data?.where?.$relatedTo) {
        await new Promise(resolve => (respond = resolve));
      }
      return request(method, path, data);
    });

    await dispatchMouseEvent(getByText('⮕'), 'click');
    expect(getListedObjects()).toEqual([]);
    await act(async () => respond());

    expect(getListedObjects()).toEqual(['C true']);
  });

  it.each([
    // The button in the list of selected objects
    ['with its button', () => dispatchMouseEvent(getByText('idC'), 'click'), () => {}],
    [
      'in the field for the IDs, which is still edited',
      async () => {
        await act(async () => getIdField().focus());
        await act(async () => enterText(getIdField(), 'idA'));
      },
      () => act(async () => getIdField().blur()),
    ],
  ])('removes an object that was deselected %s before it is known to be in a large relation', async (_, deselect, finish) => {
    related = ['A', 'C'];
    await renderRelationPicker({ limit: 1 });
    const { request: send } = Parse.CoreManager.getRESTController();
    let respond;
    send.mockImplementation(async (method, path, data) => {
      if (data?.where?.$relatedTo?.object && data.where.objectId?.$in.includes('idC')) {
        await new Promise(resolve => (respond = resolve));
      }
      return request(method, path, data);
    });

    await editIds('idA, idC');
    await dispatchMouseEvent(getByText('⮕'), 'click');
    await dispatchMouseEvent(getByText('⮕'), 'click');
    await deselect();
    await act(async () => respond());
    expect(getIdField().value).toBe('idA');
    await finish();
    expect(getListedObjects()).toEqual(['C false']);
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    const [[added, removed]] = onConfirm.mock.calls;
    expect(added).toEqual([]);
    expect(removed.map(({ id }) => id)).toEqual(['idC']);
  });

  it('keeps an object in a large relation that is found while an ID is entered', async () => {
    related = ['A', 'C'];
    await renderRelationPicker({ limit: 1 });
    const { request: send } = Parse.CoreManager.getRESTController();
    let respond;
    send.mockImplementation(async (method, path, data) => {
      if (data?.where?.$relatedTo && data.where.objectId?.$in.includes('idC')) {
        await new Promise(resolve => (respond = resolve));
      }
      return request(method, path, data);
    });
    await dispatchMouseEvent(getByText('⮕'), 'click');
    await dispatchMouseEvent(getByText('⮕'), 'click');

    await act(async () => getIdField().focus());
    await act(async () => enterText(getIdField(), 'idA, id'));
    await act(async () => respond());
    // The cursor is at the end of the text
    await act(async () => enterText(getIdField(), `${getIdField().value}B`));
    await act(async () => getIdField().blur());
    await dispatchMouseEvent(getByText('Save Relation'), 'click');

    expect(onConfirm).toHaveBeenCalledWith(['idB'], []);
  });

  it('shows an error and keeps the list if the relation can not be loaded', async () => {
    const showNote = jest.fn();
    const { request: send } = Parse.CoreManager.getRESTController();
    send.mockImplementation(async (method, path, data) => {
      if (data?.where?.$relatedTo) {
        throw new Parse.Error(Parse.Error.INTERNAL_SERVER_ERROR, 'Server error.');
      }
      return request(method, path, data);
    });

    await renderRelationPicker({ showNote });

    expect(showNote).toHaveBeenCalledWith('Server error.', true);
    expect(getListedObjects()).toEqual(['A false', 'B false']);
  });

  it('lists the page that was opened last if the responses arrive in another order', async () => {
    await renderPicker({ limit: 1 });
    const { request: send } = Parse.CoreManager.getRESTController();
    const held = [];
    send.mockImplementation(async (method, path, data) => {
      if (path === 'classes/Item' && !data.count) {
        await new Promise(resolve => held.push(resolve));
      }
      return request(method, path, data);
    });

    await dispatchMouseEvent(getByText('⮕'), 'click');
    await dispatchMouseEvent(getByText('⮕'), 'click');
    await act(async () => held[1]());
    await act(async () => held[0]());

    expect(getListedObjects()).toEqual(['C false']);
  });

  it('only ticks the checkbox for all objects if all listed objects are selected', async () => {
    const getAll = () => document.querySelector('#browser-table input[type="checkbox"]');
    await renderRelationPicker();
    await setFilter('B');
    expect(getListedObjects()).toEqual(['B false']);
    expect([getAll().checked, getAll().indeterminate]).toEqual([false, false]);

    await dispatchMouseEvent(getAll(), 'click');
    expect(getListedObjects()).toEqual(['B true']);
    expect(getAll().checked).toBe(true);

    await dispatchMouseEvent(getAll(), 'click');
    expect(getListedObjects()).toEqual(['B false']);
  });

  it('shows the context menu outside of the dialog, which would cut it off', async () => {
    await renderPicker();

    await dispatchMouseEvent(getByText('A'), 'contextmenu');

    expect(getByText('Set filter').closest('[data-modal]')).toBeNull();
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

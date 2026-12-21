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
import { List, Map } from 'immutable';
import { CurrentApp } from '../../context/currentApp';

const Filter = require('../../components/Filter/Filter.react').default;

const schema = {
  Item: {
    name: { type: 'String' },
    title: { type: 'String' },
    count: { type: 'Number' },
    createdAt: { type: 'Date' },
    updatedAt: { type: 'Date' },
    owner: { type: 'Pointer', targetClass: '_User' },
    editor: { type: 'Pointer', targetClass: '_User' },
    parent: { type: 'Pointer', targetClass: 'Item' },
  },
};
// The data browser shows a date as a JavaScript date
const date = new Date('2020-01-01T00:00:00.000Z');
const encodedDate = { __type: 'Date', iso: '2020-01-01T00:00:00.000Z' };
const relativeDate = { __type: 'RelativeDate', value: -3600 };
const pointer = { __type: 'Pointer', className: '_User', objectId: 'user1' };

let container;
let root;

beforeEach(() => {
  container = document.createElement('div');
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
});

// Changes the field of a filter, and returns the value of the filter then
function changeField(field, constraint, compareTo, newField) {
  let changeFieldOfRow;
  let filters;
  const filter = new Map({ class: 'Item', field, constraint, compareTo });
  flushSync(() =>
    root.render(
      <CurrentApp.Provider value={{}}>
        <Filter
          className="Item"
          schema={schema}
          allClasses={schema}
          filters={new List([filter])}
          onChange={newFilters => (filters = newFilters)}
          renderRow={({ key, onChangeField }) => {
            changeFieldOfRow = onChangeField;
            return <div key={key} />;
          }}
        />
      </CurrentApp.Provider>
    )
  );
  changeFieldOfRow(newField);
  return filters.get(0).get('compareTo');
}

describe('Filter', () => {
  it.each([
    ['createdAt', 'after', date, 'updatedAt', date],
    ['createdAt', 'after', date, 'createdAt', date],
    ['createdAt', 'after', encodedDate, 'updatedAt', encodedDate],
    ['createdAt', 'after', relativeDate, 'updatedAt', relativeDate],
    ['name', 'eq', 'a', 'title', 'a'],
    ['name', 'eq', '-1.5', 'count', -1.5],
    ['name', 'eq', '1e3', 'count', ''],
    ['name', 'eq', 'a', 'count', ''],
    ['count', 'eq', 5, 'name', ''],
    ['owner', 'eq', pointer, 'editor', pointer],
    ['owner', 'eq', pointer, 'parent', ''],
    ['name', 'containedIn', ['5', 'a'], 'title', ['5', 'a']],
    ['name', 'containedIn', ['5'], 'count', [5]],
    ['name', 'containedIn', ['5', 'a'], 'count', []],
    ['name', 'containedIn', '["a"', 'count', '["a"'],
  ])('changes the field %s with %s %j to %s and the value to %j', (field, constraint, compareTo, newField, value) => {
    expect(changeField(field, constraint, compareTo, newField)).toEqual(value);
  });
});

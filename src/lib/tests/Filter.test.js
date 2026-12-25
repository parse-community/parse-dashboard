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
  Note: {
    name: { type: 'String' },
    count: { type: 'String' },
    item: { type: 'Pointer', targetClass: 'Item' },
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

// Changes the field or the class of a filter, and returns the filters before and after the change
function changeFilter(field, constraint, compareTo, change, other = {}) {
  let row;
  let newFilters;
  const filters = new List([new Map({ class: 'Item', field, constraint, compareTo, ...other })]);
  flushSync(() =>
    root.render(
      <CurrentApp.Provider value={{}}>
        <Filter
          className="Item"
          schema={schema}
          allClasses={schema}
          filters={filters}
          onChange={changedFilters => (newFilters = changedFilters)}
          renderRow={props => {
            row = props;
            return <div key={props.key} />;
          }}
        />
      </CurrentApp.Provider>
    )
  );
  change(row);
  return [filters, newFilters];
}

const changeField = (field, constraint, compareTo, newField) =>
  changeFilter(field, constraint, compareTo, row => row.onChangeField(newField));

describe('Filter', () => {
  it.each([
    ['createdAt', 'after', date, 'updatedAt', date],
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
    // The data browser can't apply a text to a date field
    ['name', 'containedIn', '["a"', 'createdAt', []],
    ['createdAt', 'containedIn', ['2020-01-01'], 'updatedAt', ['2020-01-01']],
    // Parse Server accepts the ID of a pointer in a list
    ['name', 'containedIn', ['user1'], 'owner', ['user1']],
    ['owner', 'containedIn', [pointer, null], 'editor', [pointer, null]],
    ['owner', 'containedIn', [pointer], 'parent', []],
  ])('changes the field %s with %s %j to %s and the value to %j', (field, constraint, compareTo, newField, value) => {
    const [, filters] = changeField(field, constraint, compareTo, newField);

    expect(filters.get(0).toObject()).toEqual({ class: 'Item', field: newField, constraint, compareTo: value });
  });

  // The data browser changes the field to the same field if its input is only left
  it.each([
    ['createdAt', 'after', date],
    ['createdAt', 'containedIn', ['2020-01-01']],
    ['owner', 'eq', 'user1'],
  ])('does not change the filter %s with %s %j if the field stays the same', (field, constraint, compareTo) => {
    const [filters, newFilters] = changeField(field, constraint, compareTo, field);

    expect(newFilters).toBe(filters);
  });

  describe('changing the class', () => {
    const changeClass = (field, constraint, compareTo, newClass, other) =>
      changeFilter(field, constraint, compareTo, row => row.onChangeClass(newClass), other);

    // The data browser changes the class to the same class if its input is only left
    it('does not change the filter if the class stays the same', () => {
      const [filters, newFilters] = changeClass('name', 'matches', '^A', 'Item', { modifiers: 'i' });

      expect(newFilters).toBe(filters);
    });

    it('keeps the value and the options of a regular expression for the same field', () => {
      const [, filters] = changeClass('name', 'matches', '^A', 'Note', { modifiers: 'i' });

      expect(filters.get(0).toObject()).toEqual({
        class: 'Note',
        field: 'name',
        constraint: 'matches',
        compareTo: '^A',
        modifiers: 'i',
      });
    });

    it.each([
      ['a field of the same type', 'name', 'eq', 'a', { field: 'name', constraint: 'eq', compareTo: 'a' }],
      ['a field of another type', 'count', 'eq', 5, { field: 'count', constraint: 'eq', compareTo: '' }],
      ['a field without the condition', 'count', 'gt', 5, { field: 'count', constraint: 'exists', compareTo: '' }],
      ['no such field', 'title', 'eq', 'a', { field: 'name', constraint: 'eq', compareTo: '' }],
    ])('keeps the value only if the field can have it, if the new class has %s', (_, field, constraint, compareTo, expected) => {
      const [, filters] = changeClass(field, constraint, compareTo, 'Note');

      expect(filters.get(0).toObject()).toEqual({ class: 'Note', ...expected });
    });
  });
});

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
import { click, getByText, waitFor } from './domHelpers';

const BrowserFilter = require('../../components/BrowserFilter/BrowserFilter.react').default;

const fields = { name: { type: 'String' }, count: { type: 'Number' } };

let container;
let root;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
});

describe('BrowserFilter', () => {
  it('keeps the value and the options of a regular expression after the class is clicked and left', async () => {
    const applied = [];
    const filters = new List([
      new Map({ class: 'Item', field: 'name', constraint: 'matches', compareTo: '^A', modifiers: 'i' }),
    ]);
    flushSync(() =>
      root.render(
        <CurrentApp.Provider value={{}}>
          <BrowserFilter
            className="Item"
            schema={{ ...fields, Item: fields }}
            allClasses={['Item']}
            allClassesSchema={{ Item: fields }}
            filters={filters}
            savedFilters={[]}
            blacklistedFilters={[]}
            setCurrent={() => {}}
            onChange={changedFilters => applied.push(changedFilters)}
          />
        </CurrentApp.Provider>
      )
    );
    await click('Filtered');
    const classInput = await waitFor(() => {
      const input = document.querySelector('#browserFilterPopover input');
      expect(input.value).toBe('Item');
      return input;
    });

    classInput.focus();
    classInput.blur();
    await new Promise(resolve => setTimeout(resolve, 10));
    const inputs = [...document.querySelectorAll('#browserFilterPopover input')];
    expect(inputs[inputs.length - 1].value).toBe('^A');
    await click('Apply');

    await waitFor(() => expect(applied).toHaveLength(1));
    expect(applied[0].toJS()).toEqual([
      { class: 'Item', field: 'name', constraint: 'matches', compareTo: '^A', modifiers: 'i' },
    ]);
    expect(getByText('Filtered')).toBeDefined();
  });
});

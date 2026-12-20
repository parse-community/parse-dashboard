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
import * as AJAX from '../AJAX';
import { getByText, waitFor } from './domHelpers';

// Jest can't load these ESM-only packages, which the data browser imports
jest.mock('react-dnd', () => ({
  DndProvider: ({ children }) => children,
  useDrag: () => [{}, () => {}],
  useDrop: () => [{}, () => {}],
}));
jest.mock('react-dnd-html5-backend', () => ({ HTML5Backend: {} }));

const Dashboard = require('../../dashboard/Dashboard').default;

let container;
let root;

beforeEach(() => {
  jest.spyOn(AJAX, 'get').mockResolvedValue({ apps: [] });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  root.unmount();
  container.remove();
  jest.restoreAllMocks();
});

describe('Dashboard', () => {
  it.each(['/account', '/account/overview'])('shows that the page %s does not exist', async path => {
    window.history.replaceState(null, '', path);

    root.render(<Dashboard path="/" />);

    await waitFor(() => getByText('Oh no, we can\'t find that page!'));
  });
});

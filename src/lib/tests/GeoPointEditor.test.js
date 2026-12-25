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
import React from 'react';
import { createRoot } from 'react-dom/client';
import { GeoPoint } from 'parse';
import GeoPointEditor from '../../components/GeoPointEditor/GeoPointEditor.react';
import { enterText, waitFor } from './domHelpers';

describe('GeoPointEditor', () => {
  let container;
  let root;
  let onCommit;

  beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    onCommit = jest.fn();
    // React warns about the legacy lifecycle methods of this component
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    jest.restoreAllMocks();
  });

  // Renders the editor, and returns the input for the latitude
  async function render(value) {
    root.render(<GeoPointEditor value={value} width={200} onCommit={onCommit} />);
    await new Promise(resolve => setTimeout(resolve, 20));
    return waitFor(() => {
      expect(container.querySelector('input')).not.toBeNull();
      return container.querySelector('input');
    });
  }

  it('commits the entered value if it is rendered again before', async () => {
    const value = new GeoPoint(1, 2);
    const input = await render(value);
    enterText(input, '7');

    await render(value);
    input.blur();

    await waitFor(() => expect(onCommit).toHaveBeenCalled());
    expect(onCommit.mock.lastCall[0].toJSON()).toEqual(new GeoPoint(7, 2).toJSON());
  });

  it('shows a value that was changed outside of the editor', async () => {
    await render(new GeoPoint(1, 2));

    const input = await render(new GeoPoint(3, 4));

    expect(input.value).toBe('3');
  });
});

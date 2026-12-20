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
import DateTimeEditor from '../../components/DateTimeEditor/DateTimeEditor.react';
import { enterText, waitFor } from './domHelpers';

describe('DateTimeEditor', () => {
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

  it.each([
    ['the entered date', '2026-02-03T04:05:06.000Z', '2026-02-03T04:05:06.000Z'],
    ['the original date if the text is not changed', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z'],
    ['the original date if the text is not a date', 'tomorrow', '2026-01-01T00:00:00.000Z'],
  ])('commits %s when Enter is pressed', async (_, text, expected) => {
    const onCommit = jest.fn();
    root.render(
      <DateTimeEditor value={new Date('2026-01-01T00:00:00.000Z')} width={200} onCommit={onCommit} />
    );
    const input = await waitFor(() => {
      expect(container.querySelector('input')).not.toBeNull();
      return container.querySelector('input');
    });

    enterText(input, text);
    await waitFor(() => expect(input.value).toBe(text));
    input.dispatchEvent(new KeyboardEvent('keydown', { keyCode: 13, bubbles: true }));

    expect(onCommit).toHaveBeenCalledTimes(1);
    expect(onCommit.mock.lastCall[0].toISOString()).toBe(expected);
  });
});

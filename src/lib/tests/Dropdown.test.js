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
import Dropdown from '../../components/Dropdown/Dropdown.react';
import Option from '../../components/Dropdown/Option.react';
import { dispatchMouseEvent, waitFor } from './domHelpers';

describe('Dropdown', () => {
  let container;
  let root;
  let onChange;

  beforeEach(() => {
    // jsdom does not implement scrolling
    window.HTMLElement.prototype.scrollIntoView = jest.fn();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    onChange = jest.fn();
  });

  afterEach(() => {
    root.unmount();
    container.remove();
  });

  const getOptions = () => document.querySelectorAll('[role="option"]');

  function render(disabled) {
    root.render(
      <Dropdown value="de" disabled={disabled} onChange={onChange}>
        <Option value="de">de</Option>
        <Option value="fr">fr</Option>
      </Dropdown>
    );
  }

  // Opens the dropdown, disables it, and returns the element that opens it
  async function disableWhileOpen() {
    render(false);
    const trigger = await waitFor(() => {
      expect(container.querySelector('[role="combobox"]')).not.toBeNull();
      return container.querySelector('[role="combobox"]');
    });
    dispatchMouseEvent(trigger, 'click');
    await waitFor(() => expect(getOptions()).toHaveLength(2));
    render(true);
    await waitFor(() => expect(getOptions()).toHaveLength(0));
    return trigger;
  }

  it('stays closed after it is disabled while it is open', async () => {
    const trigger = await disableWhileOpen();

    render(false);
    await waitFor(() => expect(trigger.tabIndex).toBe(0));

    expect(getOptions()).toHaveLength(0);
  });

  it('selects no option with the keyboard after it is disabled while it is open', async () => {
    const trigger = await disableWhileOpen();

    for (const key of ['ArrowDown', 'Enter']) {
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      await new Promise(resolve => setTimeout(resolve));
    }

    expect(onChange).not.toHaveBeenCalled();
  });
});

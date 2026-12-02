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
jest.dontMock('../../components/BrowserCell/PointerArrayPreview.react');
jest.dontMock('../../components/Pill/Pill.react');
jest.dontMock('../../components/Icon/Icon.react');
jest.dontMock('../../components/Popover/Popover.react');
jest.dontMock('../hasAncestor');
jest.dontMock('../Position');
// The popover registers its external click handler on the next tick
jest.useFakeTimers();

import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
global.IS_REACT_ACT_ENVIRONMENT = true;
const PointerArrayPreview =
  require('../../components/BrowserCell/PointerArrayPreview.react').default;
const { isPointerValue } = require('../../components/BrowserCell/PointerArrayPreview.react');

const pointerA = {
  __type: 'Pointer',
  className: 'TargetA',
  objectId: 'pointerA',
};
const pointerB = {
  __type: 'Pointer',
  className: 'TargetB',
  objectId: 'pointerB',
};
const values = [{ label: 'Generic object' }, pointerA, ['nested', { value: 42 }], pointerB, null];

const VIEWPORT_HEIGHT = 768;
const CELL_RECT = { bottom: 130, height: 20, left: 100, right: 400, top: 110, width: 300 };

describe('PointerArrayPreview', () => {
  let container;
  let root;
  let cellRect;
  let cellHandlers;
  let bodyKeyDown;

  const flush = () => act(() => jest.runAllTimers());
  const click = element => {
    act(() => {
      element.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    flush();
  };
  const pressKey = (element, key) =>
    act(() => {
      element.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key }));
    });
  const render = element => act(() => root.render(element));
  const renderPreview = (onPointerClick = jest.fn(), previewValues = values) =>
    render(<PointerArrayPreview onPointerClick={onPointerClick} values={previewValues} />);

  const getTrigger = (scope = document) => scope.querySelector('button[aria-haspopup="dialog"]');
  const getDialogs = () => Array.from(document.querySelectorAll('[role="dialog"]'));
  const getDialog = () => getDialogs()[0];
  const getRows = () => Array.from(getDialog().querySelectorAll('li'));
  const getPointerButton = label => document.querySelector(`button[aria-label="${label}"]`);

  beforeEach(() => {
    cellRect = { ...CELL_RECT };
    jest
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(() => ({ ...cellRect }));
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: VIEWPORT_HEIGHT });
    cellHandlers = { onClick: jest.fn(), onContextMenu: jest.fn(), onDoubleClick: jest.fn() };
    bodyKeyDown = jest.fn();
    document.body.addEventListener('keydown', bodyKeyDown);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    document.body.removeEventListener('keydown', bodyKeyDown);
    container.remove();
    jest.restoreAllMocks();
  });

  it('validates complete Parse Pointer values', () => {
    expect(isPointerValue(pointerA)).toBe(true);
    expect(isPointerValue({ __type: 'Pointer', className: 'TargetA' })).toBe(false);
    expect(isPointerValue({ label: 'Generic object' })).toBe(false);
    expect(isPointerValue(null)).toBe(false);
  });

  it('shows the first pointer and the number of remaining array items', () => {
    renderPreview();

    expect(container.textContent).toContain('pointerA');
    expect(getTrigger().textContent).toBe('+4');
    expect(getTrigger().getAttribute('aria-label')).toBe('Show all 5 array items');
    expect(getTrigger().getAttribute('aria-expanded')).toBe('false');
    expect(getDialogs()).toHaveLength(0);
  });

  it('does not offer to expand an array with a single pointer', () => {
    renderPreview(jest.fn(), [pointerA]);

    expect(container.textContent).toContain('pointerA');
    expect(getTrigger()).toBeNull();
  });

  it('renders mixed values in their original order when expanded', () => {
    renderPreview();
    click(getTrigger());

    const rows = getRows();
    expect(rows).toHaveLength(values.length);
    expect(rows[0].textContent).toContain('Generic object');
    expect(rows[1].textContent).toContain('pointerA');
    expect(rows[2].textContent).toContain('Array (2)');
    expect(rows[3].textContent).toContain('pointerB');
    expect(rows[4].textContent).toContain('Null');
    expect(getDialog().textContent).toContain('5 items · 2 pointers');
    expect(getTrigger().getAttribute('aria-expanded')).toBe('true');
    expect(getTrigger().getAttribute('aria-controls')).toBe(getDialog().id);
  });

  it('labels encoded Parse types and uses singular counts', () => {
    renderPreview(jest.fn(), [pointerA, { __type: 'Date', iso: '2026-01-01T00:00:00.000Z' }]);
    click(getTrigger());

    expect(getRows()[1].textContent).toContain('Date');
    expect(getDialog().textContent).toContain('2 items · 1 pointer');
    expect(getDialog().textContent).not.toContain('1 pointers');
  });

  it('truncates long values', () => {
    renderPreview(jest.fn(), [pointerA, 'x'.repeat(500)]);
    click(getTrigger());

    const value = getRows()[1].querySelector('code').textContent;
    expect(value).toHaveLength(160);
    expect(value.endsWith('…')).toBe(true);
  });

  it('sizes the index column for the widest array index', () => {
    const expand = previewValues => {
      renderPreview(jest.fn(), previewValues);
      if (!getDialog()) {
        click(getTrigger());
      }
      return getDialog().querySelector('ol').style.getPropertyValue('--pointer-array-index-digits');
    };

    expect(expand(values)).toBe('1');
    expect(expand([pointerA, ...Array.from({ length: 10 }, (_, index) => index)])).toBe('2');
    expect(expand([pointerA, ...Array.from({ length: 100 }, (_, index) => index)])).toBe('3');
  });

  it('opens the selected pointer with its class and object id', () => {
    const onPointerClick = jest.fn();
    renderPreview(onPointerClick);
    click(getTrigger());
    click(getPointerButton('Open pointer TargetB pointerB'));

    expect(onPointerClick).toHaveBeenCalledTimes(1);
    expect(onPointerClick.mock.calls[0][0].className).toBe('TargetB');
    expect(onPointerClick.mock.calls[0][0].id).toBe('pointerB');
    expect(getDialogs()).toHaveLength(0);
  });

  it('moves the focus to the first pointer when expanded', () => {
    renderPreview();
    click(getTrigger());

    expect(document.activeElement).toBe(getPointerButton('Open pointer TargetA pointerA'));
  });

  it('closes on Escape, restores the focus and hides the key from the data browser', () => {
    renderPreview();
    click(getTrigger());
    pressKey(document.activeElement, 'Escape');

    expect(getDialogs()).toHaveLength(0);
    expect(document.activeElement).toBe(getTrigger());
    expect(bodyKeyDown).not.toHaveBeenCalled();
  });

  it('closes with the close button and restores the focus', () => {
    renderPreview();
    click(getTrigger());
    click(getPointerButton('Close array preview'));

    expect(getDialogs()).toHaveLength(0);
    expect(document.activeElement).toBe(getTrigger());
  });

  it('closes on external click without taking the focus back', () => {
    render(
      <div>
        <input />
        <PointerArrayPreview onPointerClick={jest.fn()} values={values} />
      </div>
    );
    click(getTrigger());
    const input = container.querySelector('input');
    input.focus();
    click(input);

    expect(getDialogs()).toHaveLength(0);
    expect(document.activeElement).toBe(input);
  });

  it('closes an expanded preview when another one is expanded', () => {
    render(
      <div>
        <span id="first">
          <PointerArrayPreview onPointerClick={jest.fn()} values={[pointerA, pointerB]} />
        </span>
        <span id="second">
          <PointerArrayPreview onPointerClick={jest.fn()} values={[pointerB, pointerA, null]} />
        </span>
      </div>
    );
    click(getTrigger(container.querySelector('#first')));
    click(getTrigger(container.querySelector('#second')));

    expect(getDialogs()).toHaveLength(1);
    expect(getDialog().textContent).toContain('3 items');
  });

  it('selects the cell when expanded but keeps popover events away from the cell', () => {
    render(
      <span {...cellHandlers}>
        <PointerArrayPreview onPointerClick={jest.fn()} values={values} />
      </span>
    );
    click(getTrigger());
    expect(cellHandlers.onClick).toHaveBeenCalledTimes(1);

    const row = getRows()[0];
    click(row);
    act(() => {
      row.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
      row.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }));
    });

    expect(cellHandlers.onClick).toHaveBeenCalledTimes(1);
    expect(cellHandlers.onContextMenu).not.toHaveBeenCalled();
    expect(cellHandlers.onDoubleClick).not.toHaveBeenCalled();
    expect(getDialogs()).toHaveLength(1);
  });

  it('keeps keys pressed in the popover away from the data browser shortcuts', () => {
    renderPreview();
    click(getTrigger());
    ['Backspace', 'Delete', 'Enter', 'ArrowDown', ' '].forEach(key =>
      pressKey(document.activeElement, key)
    );

    expect(bodyKeyDown).not.toHaveBeenCalled();
    expect(getDialogs()).toHaveLength(1);
  });

  it('collapses when the trigger is clicked again', () => {
    renderPreview();
    click(getTrigger());
    click(getTrigger());

    expect(getDialogs()).toHaveLength(0);
    expect(getTrigger().getAttribute('aria-expanded')).toBe('false');
  });

  it('keeps the keys that activate the trigger away from the data browser shortcuts', () => {
    renderPreview();
    getTrigger().focus();
    pressKey(getTrigger(), 'Enter');
    pressKey(getTrigger(), ' ');
    expect(bodyKeyDown).not.toHaveBeenCalled();

    pressKey(getTrigger(), 'ArrowDown');
    expect(bodyKeyDown).toHaveBeenCalledTimes(1);
  });

  it('opens above the cell when there is not enough room below', () => {
    cellRect = { ...CELL_RECT, bottom: VIEWPORT_HEIGHT - 20, top: VIEWPORT_HEIGHT - 40 };
    renderPreview();
    click(getTrigger());

    expect(getDialog().className).toContain('above');
    expect(getDialog().parentNode.style.top).toBe(`${VIEWPORT_HEIGHT - 40}px`);
  });

  it('follows the cell while the table scrolls', () => {
    renderPreview();
    click(getTrigger());
    expect(getDialog().parentNode.style.top).toBe('130px');

    cellRect = { ...CELL_RECT, bottom: 90, top: 70 };
    act(() => {
      document.dispatchEvent(new Event('scroll'));
    });

    expect(getDialogs()).toHaveLength(1);
    expect(getDialog().parentNode.style.top).toBe('90px');
  });

  it('closes when the cell scrolls out of view', () => {
    renderPreview();
    click(getTrigger());

    cellRect = { ...CELL_RECT, bottom: -10, top: -30 };
    act(() => {
      document.dispatchEvent(new Event('scroll'));
    });

    expect(getDialogs()).toHaveLength(0);
  });

  it('stays open while its own list scrolls', () => {
    renderPreview();
    click(getTrigger());

    cellRect = { ...CELL_RECT, bottom: -10, top: -30 };
    act(() => {
      getDialog().querySelector('ol').dispatchEvent(new Event('scroll'));
    });

    expect(getDialogs()).toHaveLength(1);
  });
});

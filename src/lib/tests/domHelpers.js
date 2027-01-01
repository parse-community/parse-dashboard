/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */

// Shared helpers for tests that render in jsdom without act(), because act()
// changes when React applies state updates.

// Retries until the callback does not throw, and returns its result
export async function waitFor(callback) {
  const deadline = Date.now() + 3_000;
  for (;;) {
    try {
      return callback();
    } catch (error) {
      if (Date.now() > deadline) {
        throw error;
      }
      await new Promise(resolve => setTimeout(resolve, 5));
    }
  }
}

// The first or the last of the innermost elements with the text
function getElement(text, method) {
  const element = [...document.body.querySelectorAll('*')][method](
    ({ children, textContent }) =>
      textContent === text && [...children].every(child => child.textContent !== text)
  );
  if (!element) {
    throw new Error(`No element with the text "${text}"`);
  }
  return element;
}

// The innermost element with the text
export function getByText(text) {
  return getElement(text, 'find');
}

export function dispatchMouseEvent(element, type, options) {
  element.dispatchEvent(
    new MouseEvent(type, { bubbles: true, cancelable: true, clientX: 10, clientY: 10, ...options })
  );
}

// Clicks the element with the text as soon as it is there
export async function click(text, options) {
  dispatchMouseEvent(await waitFor(() => getByText(text)), 'click', options);
}

// Clicks the last element with the text as soon as it is there, which is the one in a menu or dialog that was just
// opened
export async function clickLast(text) {
  dispatchMouseEvent(await waitFor(() => getElement(text, 'findLast')), 'click');
}

// Enters the text into an input or textarea
export function enterText(element, text) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value').set.call(element, text);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

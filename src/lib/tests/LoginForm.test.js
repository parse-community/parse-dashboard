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
import { flushSync } from 'react-dom';
import Login from '../../login/Login';

describe('Login', () => {
  let container;
  let root;
  let submissions;

  // Counts the posts of the form: by its submit event, or by calling submit() directly
  function countSubmissions(event) {
    if (!event.defaultPrevented) {
      submissions++;
    }
    event.preventDefault();
  }

  beforeEach(() => {
    submissions = 0;
    document.addEventListener('submit', countSubmissions);
    jest.spyOn(HTMLFormElement.prototype, 'submit').mockImplementation(() => submissions++);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    root.unmount();
    container.remove();
    document.getElementById('login_errors')?.remove();
    document.removeEventListener('submit', countSubmissions);
    jest.restoreAllMocks();
  });

  // Renders the login page, which asks for the one-time password after the error of the first step
  function render(error) {
    if (error) {
      const errors = document.createElement('div');
      errors.id = 'login_errors';
      errors.innerHTML = JSON.stringify({ text: error, otpLength: 6 });
      document.body.appendChild(errors);
    }
    flushSync(() => root.render(<Login path="/" />));
  }

  function enterOtp(value) {
    const input = container.querySelector('input[name="otpCode"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    flushSync(() => input.dispatchEvent(new Event('input', { bubbles: true })));
  }

  const submitButton = () => container.querySelector('input[type="submit"]');

  it('posts the form once when the button is clicked', () => {
    render();

    submitButton().click();

    expect(submissions).toBe(1);
  });

  it('posts the form once when the one-time password is entered', () => {
    render('Please enter your one-time password.');

    enterOtp('123456');

    expect(submissions).toBe(1);
  });

  it('posts the form once when the one-time password is entered and then the button is clicked', () => {
    render('Please enter your one-time password.');

    enterOtp('123456');
    submitButton().click();

    expect(submissions).toBe(1);
  });

  it('can post the form again after the page is shown again with the back button', () => {
    render();
    submitButton().click();

    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    submitButton().click();

    expect(submissions).toBe(2);
  });
});

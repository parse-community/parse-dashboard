/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import { Map } from 'immutable';

const defaultState = Map();

/**
 * StateManager handles all state used by the dashboard
 */

// Stores app-scoped states by app, not by application ID, which apps can share
const appStates = new WeakMap();
// Stores global, account-scoped states
const globalStates = {};

export function getAppState(name, app) {
  if (!app) {
    throw new Error('Cannot get state without an app');
  }
  if (!name) {
    throw new Error('Cannot get state without a state identifier');
  }
  if (!appStates.has(app)) {
    appStates.set(app, {});
  }
  const states = appStates.get(app);
  let state = states[name];
  if (!state) {
    state = states[name] = defaultState;
  }
  return state;
}

export function setAppState(name, app, state) {
  if (!app) {
    throw new Error('Cannot set state without an app');
  }
  if (!name) {
    throw new Error('Cannot set state without a state identifier');
  }
  const prev = getAppState(name, app);
  appStates.get(app)[name] = state;
  return prev;
}

export function getGlobalState(name) {
  if (!name) {
    throw new Error('Cannot get state without a state identifier');
  }
  let state = globalStates[name];
  if (!state) {
    state = globalStates[name] = defaultState;
  }
  return state;
}

export function setGlobalState(name, state) {
  if (!name) {
    throw new Error('Cannot set state without a state identifier');
  }
  const prev = getGlobalState(name);
  globalStates[name] = state;
  return prev;
}

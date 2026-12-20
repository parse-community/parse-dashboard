/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import { BROWSER_LAST_LOCATION } from './Data/Browser/Browser.react';

// The options of the React root of the dashboard
const rootOptions = {
  // Forget where the data browser was left, so that it doesn't open the page that crashed again
  onUncaughtError(error) {
    try {
      window.localStorage.removeItem(BROWSER_LAST_LOCATION);
    } catch {
      // The storage is not available
    }
    // Report the error like React does without this option
    if (window.reportError) {
      window.reportError(error);
      return;
    }
    const message = typeof error?.message === 'string' ? error.message : String(error);
    const event = new ErrorEvent('error', { bubbles: true, cancelable: true, message, error });
    if (window.dispatchEvent(event)) {
      console.error(error);
    }
  },
};

export default rootOptions;

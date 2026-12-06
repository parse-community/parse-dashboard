/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import { TextDecoder, TextEncoder } from 'util';

// react-router 7 needs TextEncoder when it loads, which the jsdom test
// environment does not provide. Import this helper before react-router.
Object.assign(global, { TextDecoder, TextEncoder });

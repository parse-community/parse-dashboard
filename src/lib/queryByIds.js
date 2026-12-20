/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import Parse from 'parse';

// Without a limit, Parse Server only returns the first 100 objects
export default function queryByIds(className, objectIds) {
  return new Parse.Query(className).containedIn('objectId', objectIds).limit(objectIds.length);
}

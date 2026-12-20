/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import queryByIds from '../queryByIds';

describe('queryByIds', () => {
  it('is not limited to the default number of objects', () => {
    const ids = Array.from({ length: 150 }, (_, i) => `id${i}`);

    const query = queryByIds('Item', ids);

    expect(query.className).toBe('Item');
    expect(query.toJSON()).toEqual({ where: { objectId: { $in: ids } }, limit: 150 });
  });
});

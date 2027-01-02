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
import Parse from 'parse';
import ServerConfigStorage from '../ServerConfigStorage';

describe('ServerConfigStorage', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('loads all configs with a key prefix when there are more than 100', async () => {
    const results = Array.from({ length: 250 }, (_, index) => ({
      get: field => {
        if (field === 'key') {
          return `view:${index}`;
        }
        if (field === 'string') {
          return `value-${index}`;
        }
        return undefined;
      },
    }));
    let limit = 100;
    let skip = 0;
    const query = {
      equalTo: jest.fn().mockReturnThis(),
      startsWith: jest.fn().mockReturnThis(),
      doesNotExist: jest.fn().mockReturnThis(),
      skip: jest.fn().mockImplementation(value => {
        skip = value;
        return query;
      }),
      limit: jest.fn().mockImplementation(value => {
        limit = value;
        return query;
      }),
      find: jest.fn().mockImplementation(() =>
        Promise.resolve(results.slice(skip, skip + limit))
      ),
    };
    jest.spyOn(Parse, 'Query').mockImplementation(() => query);

    const storage = new ServerConfigStorage({ config: {} });
    const configs = await storage.getConfigsByPrefix('view:', 'appId');

    expect(Object.keys(configs)).toHaveLength(250);
    expect(configs['view:0']).toBe('value-0');
    expect(configs['view:249']).toBe('value-249');
    expect(query.find).toHaveBeenCalledTimes(3);
  });
});

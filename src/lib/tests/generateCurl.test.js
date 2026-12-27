/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import generateCurl from '../../dashboard/Data/ApiConsole/generateCurl';

const app = {
  applicationId: 'app-id',
  masterKey: 'master-key',
  restKey: 'rest-key',
  serverURL: 'https://example.com/parse',
};

describe('generateCurl', () => {
  it('exports a DELETE request without a body', () => {
    const curl = generateCurl(app, 'DELETE', '/classes/Post/abc', null, {
      useMasterKey: true,
    });

    expect(curl).toContain('curl -X DELETE \\\n');
    expect(curl).toContain('-H "X-Parse-Master-Key: master-key" \\');
    expect(curl).not.toContain('--data-urlencode');
    expect(curl).toContain('https://example.com/parse/classes/Post/abc');
  });

  it('escapes string bodies in requests that have one', () => {
    const curl = generateCurl(app, 'POST', 'classes/Post', '{"title":"$5 \\"quote\\""}', {
      useMasterKey: false,
    });

    expect(curl).toContain('--data-urlencode "{\\"title\\":\\"\\$5 \\\\\\"quote\\\\\\"\\"}" \\\n');
  });
});

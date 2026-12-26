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
import * as AJAX from '../AJAX';
import AgentService from '../AgentService';

afterEach(() => {
  jest.restoreAllMocks();
});

describe('AgentService', () => {
  it('sends a message to the agent of an app with special characters in its name', async () => {
    const appName = '50%20 off? #1';
    const post = jest.spyOn(AJAX, 'post').mockResolvedValue({ response: 'Hello', conversationId: 'id' });

    await AgentService.sendMessage('Hi', { name: 'model' }, appName);

    // The browser resolves the path of a request like the one of a link
    const { pathname, search, hash } = new URL(post.mock.lastCall[0], 'http://localhost');
    expect([decodeURIComponent(pathname), search, hash]).toEqual([`/apps/${appName}/agent`, '', '']);
  });
});

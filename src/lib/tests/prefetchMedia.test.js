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
let prefetchMedia;
let PREFETCH_TIMEOUT;
// Link types the mocked browser supports
let supported;

beforeEach(() => {
  supported = ['preload', 'prefetch'];
  // jsdom supports neither link type
  jest
    .spyOn(window.DOMTokenList.prototype, 'supports')
    .mockImplementation(token => supported.includes(token));
  jest.spyOn(console, 'error').mockImplementation(() => {});
  // The compiled module takes hold of setTimeout when it is loaded, so load it after faking the timers
  jest.useFakeTimers();
  jest.resetModules();
  ({ default: prefetchMedia, PREFETCH_TIMEOUT } = require('../prefetchMedia'));
});

afterEach(() => {
  links().forEach(link => link.remove());
  jest.useRealTimers();
  jest.restoreAllMocks();
});

function links() {
  return Array.from(document.head.querySelectorAll('link'));
}

describe('prefetchMedia', () => {
  it('preloads images', () => {
    prefetchMedia(new Set(['https://example.com/a.jpg', 'https://example.com/b.jpg']), 'image');

    expect(links().map(link => [link.rel, link.as, link.href])).toEqual([
      ['preload', 'image', 'https://example.com/a.jpg'],
      ['preload', 'image', 'https://example.com/b.jpg'],
    ]);
  });

  it.each(['video', 'audio'])('prefetches %s', mediaType => {
    prefetchMedia(new Set(['https://example.com/a']), mediaType);

    expect(links().map(link => [link.rel, link.as, link.href])).toEqual([
      ['prefetch', mediaType, 'https://example.com/a'],
    ]);
  });

  it('removes the link once the media is loaded', () => {
    prefetchMedia(new Set(['https://example.com/a.jpg']), 'image');

    links()[0].onload();

    expect(links()).toHaveLength(0);
    expect(console.error).not.toHaveBeenCalled();
  });

  it('removes the link if the media fails to load', () => {
    prefetchMedia(new Set(['https://example.com/a.jpg']), 'image');

    links()[0].onerror();

    expect(links()).toHaveLength(0);
    expect(console.error).toHaveBeenCalledWith(
      'Failed to prefetch image: https://example.com/a.jpg'
    );
  });

  it('removes the link if the media neither loads nor fails to load', () => {
    prefetchMedia(new Set(['https://example.com/a.jpg']), 'image');

    jest.advanceTimersByTime(PREFETCH_TIMEOUT - 1);
    expect(links()).toHaveLength(1);

    jest.advanceTimersByTime(1);
    expect(links()).toHaveLength(0);
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(['onload', 'onerror'])('stops waiting for the media after %s', handler => {
    prefetchMedia(new Set(['https://example.com/a.jpg']), 'image');

    links()[0][handler]();

    expect(jest.getTimerCount()).toBe(0);
  });

  it.each(['video', 'audio'])('adds no %s link if the browser does not support prefetch links', mediaType => {
    supported = ['preload'];

    prefetchMedia(new Set(['https://example.com/a']), mediaType);

    expect(links()).toHaveLength(0);
  });

  it('adds no image link if the browser does not support preload links', () => {
    supported = ['prefetch'];

    prefetchMedia(new Set(['https://example.com/a.jpg']), 'image');

    expect(links()).toHaveLength(0);
  });

  it('does nothing without URLs', () => {
    prefetchMedia(new Set(), 'image');
    prefetchMedia(undefined, 'image');

    expect(links()).toHaveLength(0);
  });
});

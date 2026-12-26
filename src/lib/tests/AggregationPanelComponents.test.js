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
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import {
  AudioElement,
  KeyValueElement,
  VideoElement,
} from '../../components/AggregationPanel/AggregationPanelComponents';

global.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;
let pause;
let load;
// Source elements the media element still had when load() was called
let sourcesAtLoad;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  sourcesAtLoad = [];
  // jsdom does not implement media playback
  pause = jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  load = jest.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(function () {
    sourcesAtLoad.push(this.querySelectorAll('source').length);
  });
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  jest.restoreAllMocks();
});

function render(element) {
  act(() => {
    root.render(element);
  });
}

describe.each([
  ['VideoElement', VideoElement, 'video', 'https://example.com/a.mp4'],
  ['AudioElement', AudioElement, 'audio', 'https://example.com/a.mp3'],
])('%s', (name, Component, tag, url) => {
  it('renders the media source', () => {
    render(<Component url={url} />);
    const media = container.querySelector(tag);
    expect(media.querySelector('source').getAttribute('src')).toBe(url);
    expect(load).not.toHaveBeenCalled();
  });

  it('releases the media resource when removed from the page', () => {
    render(<Component url={url} />);
    const media = container.querySelector(tag);

    render(null);

    expect(media.isConnected).toBe(false);
    expect(pause).toHaveBeenCalledTimes(1);
    expect(pause.mock.instances[0]).toBe(media);
    expect(media.querySelector('source')).toBeNull();
    // load() only frees the resource if no source is left to select
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.instances[0]).toBe(media);
    expect(sourcesAtLoad).toEqual([0]);
  });

  it('releases the media resource when replaced by another URL', () => {
    render(<Component key="a" url={url} />);
    const first = container.querySelector(tag);

    render(<Component key="b" url={`${url}?next`} />);

    const second = container.querySelector(tag);
    expect(second).not.toBe(first);
    expect(first.querySelector('source')).toBeNull();
    expect(second.querySelector('source').getAttribute('src')).toBe(`${url}?next`);
    expect(load).toHaveBeenCalledTimes(1);
    expect(load.mock.instances[0]).toBe(first);
  });

  it('keeps the media resource when re-rendered', () => {
    render(<Component url={url} style={{ width: 100 }} />);
    const media = container.querySelector(tag);

    render(<Component url={url} style={{ width: 200 }} />);

    expect(container.querySelector(tag)).toBe(media);
    expect(media.querySelector('source').getAttribute('src')).toBe(url);
    expect(pause).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });

  it('keeps the media resource when effects are re-run while it stays on the page', () => {
    render(
      <React.StrictMode>
        <Component url={url} />
      </React.StrictMode>
    );

    const media = container.querySelector(tag);
    expect(media.querySelector('source').getAttribute('src')).toBe(url);
    expect(pause).not.toHaveBeenCalled();
    expect(load).not.toHaveBeenCalled();
  });
});

describe('media preload', () => {
  let observers;

  beforeEach(() => {
    observers = [];
    // jsdom does not implement IntersectionObserver
    window.IntersectionObserver = class {
      constructor(callback) {
        this.callback = callback;
        this.observed = [];
        this.disconnected = false;
        observers.push(this);
      }
      observe(element) {
        this.observed.push(element);
      }
      disconnect() {
        this.disconnected = true;
      }
    };
  });

  afterEach(() => {
    delete window.IntersectionObserver;
  });

  function intersect(observer, isIntersecting) {
    act(() => {
      observer.callback([{ isIntersecting }]);
    });
  }

  it('loads only the metadata of an audio', () => {
    render(<AudioElement url="https://example.com/a.mp3" />);
    expect(container.querySelector('audio').getAttribute('preload')).toBe('metadata');
    expect(observers).toHaveLength(0);
  });

  it('loads only the metadata of a video that is out of view', () => {
    render(<VideoElement url="https://example.com/a.mp4" />);
    const video = container.querySelector('video');
    expect(video.getAttribute('preload')).toBe('metadata');
    expect(observers).toHaveLength(1);
    expect(observers[0].observed).toEqual([video]);

    intersect(observers[0], false);

    expect(video.getAttribute('preload')).toBe('metadata');
    expect(observers[0].disconnected).toBe(false);
  });

  it('loads a video once it comes into view', () => {
    render(<VideoElement url="https://example.com/a.mp4" />);
    const video = container.querySelector('video');

    intersect(observers[0], true);

    expect(container.querySelector('video')).toBe(video);
    expect(video.hasAttribute('preload')).toBe(false);
    expect(observers).toHaveLength(1);
    expect(observers[0].disconnected).toBe(true);
    expect(load).not.toHaveBeenCalled();
  });

  it('stops observing a video that is removed from the page', () => {
    render(<VideoElement url="https://example.com/a.mp4" />);

    render(null);

    expect(observers).toHaveLength(1);
    expect(observers[0].disconnected).toBe(true);
  });

  it('loads a video right away if its visibility cannot be observed', () => {
    delete window.IntersectionObserver;

    render(<VideoElement url="https://example.com/a.mp4" />);

    expect(container.querySelector('video').hasAttribute('preload')).toBe(false);
  });
});

describe('KeyValueElement', () => {
  it('links to a page of an app with special characters in its name', () => {
    const appName = '50%20 off? #1';
    const item = { key: 'Owner', value: 'Alice', url: 'browser/_User', isRelativeUrl: true };

    render(<KeyValueElement item={item} appName={appName} />);

    // The page of the dashboard resolves relative links against its mount path
    const { pathname, search, hash } = new URL(container.querySelector('a').getAttribute('href'), 'http://localhost/');
    expect([decodeURIComponent(pathname), search, hash]).toEqual([`/apps/${appName}/${item.url}`, '', '']);
  });
});

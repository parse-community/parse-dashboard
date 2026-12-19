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
import AggregationPanel from '../../components/AggregationPanel/AggregationPanel';

global.IS_REACT_ACT_ENVIRONMENT = true;

let container;
let root;
let load;

beforeEach(() => {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  // jsdom does not implement media playback
  jest.spyOn(window.HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  load = jest.spyOn(window.HTMLMediaElement.prototype, 'load').mockImplementation(() => {});
});

afterEach(() => {
  act(() => {
    root.unmount();
  });
  container.remove();
  jest.restoreAllMocks();
});

function panelData(name) {
  return {
    panel: {
      segments: [
        {
          title: 'Media',
          items: [
            { type: 'video', url: `https://example.com/${name}.mp4` },
            { type: 'audio', url: `https://example.com/${name}.mp3` },
          ],
        },
      ],
    },
  };
}

function render(props) {
  act(() => {
    root.render(
      <AggregationPanel
        showAggregatedData={true}
        isLoadingCloudFunction={false}
        errorAggregatedData={{}}
        setErrorAggregatedData={() => {}}
        setSelectedObjectId={() => {}}
        showNote={() => {}}
        className="Profile"
        appName="app"
        {...props}
      />
    );
  });
}

function media() {
  return Array.from(container.querySelectorAll('video,audio'));
}

describe('AggregationPanel', () => {
  it('releases the media of an object while the next object is loading', () => {
    render({ selectedObjectId: 'a', data: panelData('a') });
    const shown = media();
    expect(shown).toHaveLength(2);

    render({ selectedObjectId: 'b', data: panelData('a'), isLoadingCloudFunction: true });

    expect(media()).toHaveLength(0);
    expect(load.mock.instances).toEqual(shown);
    shown.forEach(element => expect(element.querySelector('source')).toBeNull());
  });

  it('releases the media of an object that is replaced by another object', () => {
    render({ selectedObjectId: 'a', data: panelData('a') });
    const shown = media();

    render({ selectedObjectId: 'b', data: panelData('b') });

    const next = media();
    expect(next).toHaveLength(2);
    expect(load.mock.instances).toEqual(shown);
    next.forEach(element => expect(element.querySelector('source')).not.toBeNull());
  });

  it('keeps the media of an object that is shown again', () => {
    render({ selectedObjectId: 'a', data: panelData('a') });
    const shown = media();

    render({ selectedObjectId: 'a', data: panelData('a') });

    expect(media()).toEqual(shown);
    expect(load).not.toHaveBeenCalled();
  });
});

/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */

// Time in milliseconds after which the link of a prefetch is removed regardless of its outcome.
export const PREFETCH_TIMEOUT = 60_000;

// Fetches media ahead of its use, so that it is served from the browser cache later.
export default function prefetchMedia(urls, mediaType) {
  if (!urls || urls.size === 0) {
    return;
  }

  const rel = mediaType === 'image' ? 'preload' : 'prefetch';
  // A browser ignores a link of a type it does not support.
  if (!document.createElement('link').relList.supports(rel)) {
    return;
  }

  urls.forEach(url => {
    const link = document.createElement('link');
    link.rel = rel;
    link.as = mediaType;
    link.href = url;

    // Removes the link if the browser reports neither a load nor an error.
    const timeout = setTimeout(() => link.remove(), PREFETCH_TIMEOUT);

    link.onload = () => {
      clearTimeout(timeout);
      link.remove();
    };

    link.onerror = () => {
      clearTimeout(timeout);
      console.error(`Failed to prefetch ${mediaType}: ${url}`);
      link.remove();
    };

    document.head.appendChild(link);
  });
}

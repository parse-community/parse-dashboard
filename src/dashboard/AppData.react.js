/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import React from 'react';
import AppSelector from 'dashboard/AppSelector.react';
import AppsManager from 'lib/AppsManager';
import { CurrentApp } from 'context/currentApp';
import { Outlet, useLocation, useNavigate, useParams } from 'react-router';

// Decodes an address or a part of it, or returns null if it can't be decoded
function decode(value) {
  try {
    return decodeURIComponent(value);
  } catch {
    return null;
  }
}

function AppData() {
  const navigate = useNavigate();
  const params = useParams();
  const { pathname } = useLocation();

  if (params.appId === '_') {
    return <AppSelector />;
  }

  // The router leaves the name of the app encoded if it can't decode another part of the address
  const isDecoded = decode(pathname) !== null;
  const name = isDecoded ? params.appId : decode(params.appId) ?? params.appId;
  // Find by name to catch edge cases around escaping apostrophes in URLs
  const current = AppsManager.findAppBySlugOrName(name);

  if (current) {
    current.setParseKeys();
  } else {
    navigate('/apps', { replace: true });
    return <div />;
  }

  return (
    <CurrentApp.Provider value={current}>
      <Outlet />
    </CurrentApp.Provider>
  );
}

export default AppData;

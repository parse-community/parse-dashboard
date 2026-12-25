/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import React from 'react';
import * as StoreManager from 'lib/stores/StoreManager';
import { CurrentApp } from 'context/currentApp';

export default function subscribeTo(name, prop) {
  return function (Component) {
    const store = StoreManager.getStore(name);
    const displayName = Component.displayName || Component.name || 'Component';

    function SubscribedComponent(props) {
      const currentApp = React.useContext(CurrentApp);
      // Only renders the component again, as the store also reports results of other apps
      const [, setData] = React.useState(() => store.getData(currentApp));

      React.useEffect(() => {
        // Update data when currentApp changes
        setData(store.getData(currentApp));

        const handleNewData = newData => {
          // Use functional update to avoid stale closure issue
          setData(prevData => (prevData !== newData ? newData : prevData));
        };

        const subscriptionId = store.subscribe(handleNewData);

        return () => {
          store.unsubscribe(subscriptionId);
        };
      }, [currentApp]);

      const dispatch = (type, params = {}) => {
        if (store.isGlobal) {
          return store.dispatch(type, params);
        }
        return store.dispatch(type, params, currentApp);
      };

      const extras = {
        [prop]: {
          // Always the data of the current app, which the state doesn't have yet when another app is opened
          data: store.getData(currentApp),
          dispatch,
        },
      };

      return <Component {...props} {...extras} />;
    }

    SubscribedComponent.displayName = `subscribeTo(${displayName})`;

    // In case you need to add static properties to the original Component
    SubscribedComponent.original = Component;

    return SubscribedComponent;
  };
}

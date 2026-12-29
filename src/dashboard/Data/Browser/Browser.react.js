/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import CategoryList from 'components/CategoryList/CategoryList.react';
import EmptyState from 'components/EmptyState/EmptyState.react';
import SidebarAction from 'components/Sidebar/SidebarAction';
import DashboardView from 'dashboard/DashboardView.react';
import AddColumnDialog from 'dashboard/Data/Browser/AddColumnDialog.react';
import AttachRowsDialog from 'dashboard/Data/Browser/AttachRowsDialog.react';
import AttachSelectedRowsDialog from 'dashboard/Data/Browser/AttachSelectedRowsDialog.react';
import styles from 'dashboard/Data/Browser/Browser.scss';
import CloneSelectedRowsDialog from 'dashboard/Data/Browser/CloneSelectedRowsDialog.react';
import CreateClassDialog from 'dashboard/Data/Browser/CreateClassDialog.react';
import DataBrowser from 'dashboard/Data/Browser/DataBrowser.react';
import DeleteRowsDialog from 'dashboard/Data/Browser/DeleteRowsDialog.react';
import DropClassDialog from 'dashboard/Data/Browser/DropClassDialog.react';
import EditRowDialog from 'dashboard/Data/Browser/EditRowDialog.react';
import ExecuteScriptRowsDialog from 'dashboard/Data/Browser/ExecuteScriptRowsDialog.react';
import ScriptResponseModal from 'dashboard/Data/Browser/ScriptResponseModal.react';
import ExportDialog from 'dashboard/Data/Browser/ExportDialog.react';
import ExportSchemaDialog from 'dashboard/Data/Browser/ExportSchemaDialog.react';
import ExportSelectedRowsDialog from 'dashboard/Data/Browser/ExportSelectedRowsDialog.react';
import ImportDataDialog from 'dashboard/Data/Browser/ImportDataDialog.react';
import {
  parseImportJSON,
  parseImportCSV,
  buildBatchRequests,
  sendBatchImport,
  checkDuplicates,
} from 'lib/importData';
import Notification from 'dashboard/Data/Browser/Notification.react';
import PointerKeyDialog from 'dashboard/Data/Browser/PointerKeyDialog.react';
import RemoveColumnDialog from 'dashboard/Data/Browser/RemoveColumnDialog.react';
import AddArrayEntryDialog from 'dashboard/Data/Config/AddArrayEntryDialog.react';
import { List, Map } from 'immutable';
import { get } from 'lib/AJAX';
import * as ClassPreferences from 'lib/ClassPreferences';
import * as ColumnPreferences from 'lib/ColumnPreferences';
import { DefaultColumns, SpecialClasses } from 'lib/Constants';
import generatePath from 'lib/generatePath';
import prettyNumber from 'lib/prettyNumber';
import queryByIds from 'lib/queryByIds';
import queryFromFilters from 'lib/queryFromFilters';
import { ActionTypes } from 'lib/stores/SchemaStore';
import { ActionTypes as ConfigActionTypes } from 'lib/stores/ConfigStore';
import { getStore } from 'lib/stores/StoreManager';
import stringCompare from 'lib/stringCompare';
import subscribeTo from 'lib/subscribeTo';
import { withRouter } from 'lib/withRouter';
import FilterPreferencesManager from 'lib/FilterPreferencesManager';
import { prefersServerStorage } from 'lib/StoragePreferences';
import { isFormResponse, executeScriptCallback } from 'lib/ScriptUtils';
import Parse from 'parse';
import React from 'react';
import { Helmet } from 'react-helmet';
import { useBeforeUnload } from 'react-router';
import BrowserFooter from './BrowserFooter.react';

const SELECTED_ROWS_MESSAGE = 'There are selected rows. Are you sure you want to leave this page?';
const EMPTY_FILTERS_ARRAY = [];

function SelectedRowsNavigationPrompt({ when }) {
  const message = SELECTED_ROWS_MESSAGE;

  React.useEffect(() => {
    if (!when) {
      return;
    }

    const handleBeforeUnload = event => {
      event.preventDefault();
      event.returnValue = message;
      return message;
    };

    const handleLinkClick = event => {
      if (event.defaultPrevented) {
        return;
      }
      if (event.button !== 0) {
        return;
      }
      if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey) {
        return;
      }
      const anchor = event.target.closest('a[href]');
      if (!anchor || anchor.target === '_blank') {
        return;
      }
      const href = anchor.getAttribute('href');
      if (!href || href === '#') {
        return;
      }
      if (!window.confirm(message)) {
        event.preventDefault();
        event.stopPropagation();
      }
    };

    const handlePopState = () => {
      if (!window.confirm(message)) {
        window.history.go(1);
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    document.addEventListener('click', handleLinkClick, true);
    window.addEventListener('popstate', handlePopState);

    return () => {
      window.removeEventListener('beforeunload', handleBeforeUnload);
      document.removeEventListener('click', handleLinkClick, true);
      window.removeEventListener('popstate', handlePopState);
    };
  }, [when, message]);

  useBeforeUnload(
    React.useCallback(
      event => {
        if (when) {
          event.preventDefault();
          event.returnValue = message;
          return message;
        }
      },
      [when, message]
    )
  );

  return null;
}

// The key of the local storage for the locations where the data browser was left, by app
export const BROWSER_LAST_LOCATION = 'browser_last_location';

@subscribeTo('Schema', 'schema')
@withRouter
class Browser extends DashboardView {
  constructor() {
    super();
    this.section = 'Core';
    this.subsection = 'Browser';
    this.noteTimeout = null;
    this.currentQuery = null;
    this.lastRelationRequest = 0;
    this.lastCountRequest = 0;
    this.filterPreferencesManager = null;
    const limit = window.localStorage?.getItem('browserLimit');

    this.state = {
      showCreateClassDialog: false,
      showAddColumnDialog: false,
      showRemoveColumnDialog: false,
      showDropClassDialog: false,
      showExportDialog: false,
      showExportSchemaDialog: false,
      showAttachRowsDialog: false,
      showEditRowDialog: false,
      showPointerKeyDialog: false,
      rowsToDelete: null,
      rowsToExport: null,
      showImportDialog: false,

      relation: null,
      counts: {},
      // The classes whose rows could not be counted
      failedCounts: {},
      computingClassCounts: false,
      filteredCounts: {},
      clp: {},
      filters: new List(),
      ordering: '-createdAt',
      skip: 0,
      limit: limit ? parseInt(limit) : 100,
      selection: {},
      exporting: false,
      exportingCount: 0,

      data: null,
      lastMax: -1,
      newObject: null,
      editCloneRows: null,

      lastError: null,
      lastNote: null,

      relationCount: 0,

      isUnique: false,
      uniqueField: null,
      keepAddingCols: false,
      markRequiredFieldRow: 0,
      requiredColumnFields: [],

      useMasterKey: true,
      currentUser: Parse.User.current(),

      processedScripts: 0,

      reloadDataTableAfterScript: window.localStorage?.getItem('reloadDataTableAfterScript') === 'true',

      rowCheckboxDragging: false,
      draggedRowSelection: false,

      classes: {},
      allClassesSchema: {},
      configData: {},
      classwiseCloudFunctions: {},
      classFilters: {}, // Map of className -> filters array
      selectedCellsCount: 0,
      selectedData: [],

      scriptResponseModal: null,

      // Cloud Config array params for context menu
      arrayConfigParams: [],
      showAddToConfigDialog: false,
      addToConfigParam: '',
      addToConfigLastType: null,
      addToConfigPrefillValue: '',
    };

    this._isMounted = false;

    this.addLocation = this.addLocation.bind(this);
    this.allClassesSchema = this.getAllClassesSchema.bind(this);
    this.removeLocation = this.removeLocation.bind(this);
    this.prefetchData = this.prefetchData.bind(this);
    this.fetchData = this.fetchData.bind(this);
    this.fetchRelation = this.fetchRelation.bind(this);
    this.fetchRelationCount = this.fetchRelationCount.bind(this);
    this.fetchNextPage = this.fetchNextPage.bind(this);
    this.updateFilters = this.updateFilters.bind(this);
    this.updateURL = this.updateURL.bind(this);
    this.showRemoveColumn = this.showRemoveColumn.bind(this);
    this.showDeleteRows = this.showDeleteRows.bind(this);
    this.showDropClass = this.showDropClass.bind(this);
    this.showExport = this.showExport.bind(this);
    this.login = this.login.bind(this);
    this.logout = this.logout.bind(this);
    this.toggleMasterKeyUsage = this.toggleMasterKeyUsage.bind(this);
    this.showAttachRowsDialog = this.showAttachRowsDialog.bind(this);
    this.cancelAttachRows = this.cancelAttachRows.bind(this);
    this.confirmAttachRows = this.confirmAttachRows.bind(this);
    this.showAttachSelectedRowsDialog = this.showAttachSelectedRowsDialog.bind(this);
    this.showExecuteScriptRowsDialog = this.showExecuteScriptRowsDialog.bind(this);
    this.confirmExecuteScriptRows = this.confirmExecuteScriptRows.bind(this);
    this.cancelExecuteScriptRowsDialog = this.cancelExecuteScriptRowsDialog.bind(this);
    this.handleScriptModalResponse = this.handleScriptModalResponse.bind(this);
    this.cancelScriptResponseModal = this.cancelScriptResponseModal.bind(this);
    this.confirmScriptResponseModal = this.confirmScriptResponseModal.bind(this);
    this.refreshObjects = this.refreshObjects.bind(this);
    this.toggleReloadDataTableAfterScript = this.toggleReloadDataTableAfterScript.bind(this);
    this.confirmAttachSelectedRows = this.confirmAttachSelectedRows.bind(this);
    this.cancelAttachSelectedRows = this.cancelAttachSelectedRows.bind(this);
    this.showCloneSelectedRowsDialog = this.showCloneSelectedRowsDialog.bind(this);
    this.confirmCloneSelectedRows = this.confirmCloneSelectedRows.bind(this);
    this.cancelCloneSelectedRows = this.cancelCloneSelectedRows.bind(this);
    this.showExportSelectedRowsDialog = this.showExportSelectedRowsDialog.bind(this);
    this.showExportSchemaDialog = this.showExportSchemaDialog.bind(this);
    this.confirmExportSelectedRows = this.confirmExportSelectedRows.bind(this);
    this.cancelExportSelectedRows = this.cancelExportSelectedRows.bind(this);
    this.showImportDialog = this.showImportDialog.bind(this);
    this.confirmImport = this.confirmImport.bind(this);
    this.cancelImportDialog = this.cancelImportDialog.bind(this);
    this.getClassRelationColumns = this.getClassRelationColumns.bind(this);
    this.showCreateClass = this.showCreateClass.bind(this);
    this.refresh = this.refresh.bind(this);
    this.deleteFilter = this.deleteFilter.bind(this);
    this.editFilter = this.editFilter.bind(this);
    this.selectRow = this.selectRow.bind(this);
    this.updateRow = this.updateRow.bind(this);
    this.updateOrdering = this.updateOrdering.bind(this);
    this.handlePointerClick = this.handlePointerClick.bind(this);
    this.handlePointerCmdClick = this.handlePointerCmdClick.bind(this);
    this.handleCLPChange = this.handleCLPChange.bind(this);
    this.setRelation = this.setRelation.bind(this);
    this.showAddColumn = this.showAddColumn.bind(this);
    this.addRow = this.addRow.bind(this);
    this.addRowWithModal = this.addRowWithModal.bind(this);
    this.showCreateClass = this.showCreateClass.bind(this);
    this.createClass = this.createClass.bind(this);
    this.addColumn = this.addColumn.bind(this);
    this.addColumnAndContinue = this.addColumnAndContinue.bind(this);
    this.removeColumn = this.removeColumn.bind(this);
    this.showNote = this.showNote.bind(this);
    this.showEditRowDialog = this.showEditRowDialog.bind(this);
    this.closeEditRowDialog = this.closeEditRowDialog.bind(this);
    this.handleShowAcl = this.handleShowAcl.bind(this);
    this.onDialogToggle = this.onDialogToggle.bind(this);
    this.addEditCloneRows = this.addEditCloneRows.bind(this);
    this.abortAddRow = this.abortAddRow.bind(this);
    this.saveNewRow = this.saveNewRow.bind(this);
    this.showPointerKeyDialog = this.showPointerKeyDialog.bind(this);
    this.onChangeDefaultKey = this.onChangeDefaultKey.bind(this);
    this.saveEditCloneRow = this.saveEditCloneRow.bind(this);
    this.abortEditCloneRow = this.abortEditCloneRow.bind(this);
    this.cancelPendingEditRows = this.cancelPendingEditRows.bind(this);
    this.redirectToFirstClass = this.redirectToFirstClass.bind(this);
    this.onMouseDownRowCheckBox = this.onMouseDownRowCheckBox.bind(this);
    this.onMouseUpRowCheckBox = this.onMouseUpRowCheckBox.bind(this);
    this.onMouseOverRowCheckBox = this.onMouseOverRowCheckBox.bind(this);
    this.classAndCloudFuntionMap = this.classAndCloudFuntionMap.bind(this);
    this.handleCellSelectionChange = this.handleCellSelectionChange.bind(this);
    this.fetchArrayConfigParams = this.fetchArrayConfigParams.bind(this);
    this.handleAddToArrayConfig = this.handleAddToArrayConfig.bind(this);
    this.handleConfirmAddToConfig = this.handleConfirmAddToConfig.bind(this);

    this.importDialogRef = null;

    this.dataBrowserRef = React.createRef();
  }

  componentWillMount() {
    const currentApp = this.context;
    if (!currentApp.preventSchemaEdits) {
      this.action = new SidebarAction('Create a class', this.showCreateClass.bind(this));
    }

    if (this.props.params.className) {
      this.prefetchData(this.props, this.context);
    }
  }

  componentDidMount() {
    this._isMounted = true;
    const { params, schema } = this.props;
    const isLastLocationOpened = this.addLocation(this.props);
    // Not in componentWillMount, because React Router ignores a redirect before the mount
    schema
      .dispatch(ActionTypes.FETCH)
      .then(data => {
        // If the schema was already loaded, no new props arrive that lead to the first class
        if (data === schema.data && !params.className && !isLastLocationOpened) {
          this.redirectToFirstClass(data.get('classes'));
        }
        return this.handleFetchedSchema();
      })
      .catch(error => console.error(error));
    window.addEventListener('mouseup', this.onMouseUpRowCheckBox);
    get('/parse-dashboard-config.json').then(data => {
      this.setState({ configData: data });
      // Use the fetched `data` directly rather than this.state.configData: under
      // React 18 automatic batching the setState above has not applied yet here.
      this.classAndCloudFuntionMap(data);
    });

    // Fetch Cloud Config array params for context menu
    this.fetchArrayConfigParams();

    // Initialize FilterPreferencesManager
    if (this.context) {
      this.filterPreferencesManager = new FilterPreferencesManager(this.context);
      // Load all class filters if schema is already available
      if (this.props.schema?.data?.get('classes')) {
        this.loadAllClassFilters();
      }
    }
  }

  async loadAllClassFilters(propsToUse, app = this.context) {
    if (!this.filterPreferencesManager) {
      return;
    }

    // Use provided props or fall back to this.props
    const props = propsToUse || this.props;
    const schema = props.schema;
    if (!schema || !schema.data) {
      return;
    }

    const classFilters = {};

    // Load filters for all classes
    const classList = schema.data.get('classes');
    if (classList) {
      const classNames = Object.keys(classList.toObject());
      await Promise.all(
        classNames.map(async (className) => {
          try {
            const filters = await this.filterPreferencesManager.getFilters(
              app.applicationId,
              className
            );
            classFilters[className] = filters || [];
          } catch (error) {
            console.error(`Failed to load filters for class ${className}:`, error);
            classFilters[className] = [];
          }
        })
      );
    }

    // Check if component is still mounted before updating state
    if (this._isMounted) {
      this.setState({ classFilters });
    }
  }

  componentWillUnmount() {
    this._isMounted = false;
    this._isUnmounted = true;
    if (this.currentQuery) {
      this.currentQuery.cancel();
    }
    this.removeLocation();
    window.removeEventListener('mouseup', this.onMouseUpRowCheckBox);
  }

  componentWillReceiveProps(nextProps, nextContext) {
    if (nextProps.params.appId !== this.props.params.appId) {
      this.removeLocation();
      this.addLocation(nextProps);
      // The permissions and row counts of the previous app don't apply, and neither do the counts that are still requested
      this.lastCountRequest++;
      this.setState({ clp: {}, counts: {}, failedCounts: {}, computingClassCounts: false });
    }
    if (
      this.props.params.appId !== nextProps.params.appId ||
      this.props.params.className !== nextProps.params.className ||
      this.props.location.search !== nextProps.location.search ||
      this.props.params?.entityId !== nextProps.params?.entityId ||
      this.props.params?.relationName !== nextProps.params?.relationName
    ) {
      if (this.props.params.appId !== nextProps.params.appId || !this.props.params.className) {
        // The objects of the previous app must not stay, because they could be changed or deleted
        this.setState({ relation: null, data: null });
        Parse.Object._clearAllState();

        nextProps.schema
          .dispatch(ActionTypes.FETCH)
          .then(() => this.handleFetchedSchema())
          .catch(error => console.error(error));
      }
      this.prefetchData(nextProps, nextContext);
    }
    if (!nextProps.params.className && nextProps.schema.data.get('classes')) {
      const t = nextProps.schema.data.get('classes');
      this.classes = Object.keys(t.toObject());
      this.allClassesSchema = this.getAllClassesSchema(
        this.classes,
        nextProps.schema.data.get('classes')
      );
      this.redirectToFirstClass(nextProps.schema.data.get('classes'), nextContext);
    }

    // Load filters when schema becomes available or changes
    if (
      nextProps.schema?.data?.get('classes') &&
      (!this.props.schema?.data?.get('classes') ||
        this.props.params.appId !== nextProps.params.appId)
    ) {
      this.loadAllClassFilters(nextProps, nextContext);
    }

    // Refresh Cloud Config array params when app changes
    if (this.props.params.appId !== nextProps.params.appId) {
      this.fetchArrayConfigParams(nextContext);
    }
  }

  handleCellSelectionChange(selectedCellsCount, selectedData) {
    this.setState({ selectedCellsCount, selectedData });
  }

  // Opens the last location if the URL names no class, and returns true if there is one
  addLocation({ params: { appId, className }, location }) {
    if (window.localStorage) {
      const currentSearch = location?.search;
      if (currentSearch) {
        const params = new URLSearchParams(currentSearch);
        if (params.has('filters')) {
          return;
        }
      }
      let pathname = null;
      const newLastLocations = [];

      const lastLocations = JSON.parse(window.localStorage.getItem(BROWSER_LAST_LOCATION));
      lastLocations?.forEach(lastLocation => {
        if (lastLocation.appId !== appId) {
          newLastLocations.push(lastLocation);
        } else {
          pathname = lastLocation.location;
        }
      });

      window.localStorage.setItem(BROWSER_LAST_LOCATION, JSON.stringify(newLastLocations));
      // A URL that names a class opens that class
      if (pathname && !className) {
        setTimeout(
          function () {
            this.props.navigate(pathname);
          }.bind(this)
        );
        return true;
      }
    }
  }

  classAndCloudFuntionMap(data) {
    const classMap = {};
    data.apps.forEach(app => {
      const appName = app.appName;
      classMap[`${app.appId}${appName}`] = {};
      app.infoPanel &&
        app.infoPanel.forEach(panel => {
          panel.classes.forEach(className => {
            if (!classMap[`${app.appId}${appName}`][className]) {
              classMap[`${app.appId}${appName}`][className] = [];
            }
            classMap[`${app.appId}${appName}`][className].push({
              title: panel.title,
              cloudCodeFunction: panel.cloudCodeFunction,
              classes: panel.classes,
              prefetchObjects: panel.prefetchObjects || 0,
              prefetchStale: panel.prefetchStale || 0,
              prefetchImage: panel.prefetchImage ?? true,
              prefetchVideo: panel.prefetchVideo ?? true,
              prefetchAudio: panel.prefetchAudio ?? true,
            });
          });
        });
    });

    this.setState({ classwiseCloudFunctions: classMap });
  }

  removeLocation() {
    if (window.localStorage) {
      const lastLocation = {
        appId: this.props.params.appId,
        location: `${this.props.location.pathname}${this.props.location.search}`,
      };
      const currentLastLocation = JSON.parse(window.localStorage.getItem(BROWSER_LAST_LOCATION));
      const updatedLastLocation = [...(currentLastLocation || []), lastLocation];
      window.localStorage.setItem(BROWSER_LAST_LOCATION, JSON.stringify(updatedLastLocation));
    }
  }

  async prefetchData(props, context) {
    // Requests for the previous view must not change the table anymore
    const request = ++this.lastRelationRequest;
    const pagination = this.extractPaginationFromQuery(props);
    const { className, entityId, relationName } = props.params;
    const isRelationRoute = entityId && relationName;

    // Check if we're in edit filter mode (don't load data)
    const query = new URLSearchParams(props.location.search);
    const isEditFilterMode = query.get('editFilter') === 'true';

    // The relation of another app isn't the one of the URL, also with the same IDs
    let relation = props.params.appId === this.props.params.appId ? this.state.relation : null;
    if (isRelationRoute && !this.isRelationOfURL(relation, props)) {
      const parentObjectQuery = new Parse.Query(className);
      const { useMasterKey } = this.state;
      let parent;
      try {
        parent = await parentObjectQuery.get(entityId, { useMasterKey });
      } catch (error) {
        if (request === this.lastRelationRequest) {
          // The objects of the previous view must not stay, because they could be changed or deleted
          this.setState({ data: [], relation: null, selection: {} });
          this.showNote(error.message, true);
        }
        return;
      }
      if (request !== this.lastRelationRequest) {
        return;
      }
      relation = parent.relation(relationName);
    }
    const filters = this.extractFiltersFromQuery(
      props,
      isRelationRoute ? relation.targetClassName : className
    );

    // Use pagination from URL if available, otherwise keep current state or use defaults
    const skip = pagination.skip;
    const limit = pagination.limit !== null ? pagination.limit : this.state.limit;

    this.setState(
      {
        data: isEditFilterMode ? [] : null, // Set empty array in edit mode to avoid loading
        newObject: null,
        lastMax: -1,
        ordering: ColumnPreferences.getColumnSort(false, context.applicationId, className),
        selection: {},
        relation: isRelationRoute ? relation : null,
        skip,
        limit,
      },
      () => {
        // Only fetch data if not in edit filter mode
        if (!isEditFilterMode) {
          if (isRelationRoute) {
            this.fetchRelation(relation, filters);
          } else if (className) {
            this.fetchData(className, filters);
          }
        }
      }
    );
  }

  // Whether the relation is the one of the URL, which it isn't while another one loads after a step in the history
  isRelationOfURL(relation, props = this.props) {
    const { className, entityId, relationName } = props.params;
    return (
      relation?.parent.className === className &&
      relation.parent.id === entityId &&
      relation.key === relationName
    );
  }

  // The class of the listed objects, which is the class of the objects of a relation in its view
  getListedClassName() {
    return this.state.relation?.targetClassName ?? this.props.params.className;
  }

  // Reads the filters from the URL, which are for the class of the listed objects if they have no class
  extractFiltersFromQuery(props, listedClassName) {
    let filters = new List();
    //TODO: url limit issues ( we may want to check for url limit), unlikely but possible to run into
    if (!props || !props.location || !props.location.search) {
      return filters;
    }
    const query = new URLSearchParams(props.location.search);
    if (query.has('filters')) {
      const queryFilters = JSON.parse(query.get('filters'));
      queryFilters.forEach(
        filter => {
          // Convert date strings to Parse Date objects for proper Parse query functionality
          const processedFilter = { ...filter, class: filter.class || listedClassName };

          // Check the schema to see if this field is a Date type
          const classes = props.schema?.data?.get('classes');
          const className = processedFilter.class;
          const fieldName = processedFilter.field;

          if (classes && className && fieldName) {
            const classSchema = classes.get(className);
            const fieldType = classSchema?.get(fieldName)?.type;

            // If field type is Date and compareTo is not already a Date object, convert it
            if (fieldType === 'Date' &&
                processedFilter.compareTo &&
                typeof processedFilter.compareTo !== 'object') {
              processedFilter.compareTo = {
                __type: 'Date',
                iso: new Date(processedFilter.compareTo).toISOString()
              };
            }
          }

          filters = filters.push(Map(processedFilter));
        }
      );
    }
    return filters;
  }

  extractPaginationFromQuery(props) {
    const pagination = { skip: 0, limit: null };
    if (!props || !props.location || !props.location.search) {
      return pagination;
    }
    const query = new URLSearchParams(props.location.search);
    if (query.has('skip')) {
      const skip = parseInt(query.get('skip'), 10);
      if (!isNaN(skip) && skip >= 0) {
        pagination.skip = skip;
      }
    }
    if (query.has('limit')) {
      const limit = parseInt(query.get('limit'), 10);
      if (!isNaN(limit) && limit > 0) {
        pagination.limit = limit;
      }
    }
    return pagination;
  }

  updateURL(newSkip = null, newLimit = null) {
    const source = this.props.params.className;
    if (!source) {
      return;
    }

    const skip = newSkip !== null ? newSkip : this.state.skip;
    const limit = newLimit !== null ? newLimit : this.state.limit;

    // Build query parameters preserving existing ones
    const currentUrlParams = new URLSearchParams(window.location.search);
    const queryParams = new URLSearchParams();

    // Preserve filters and filterId
    if (currentUrlParams.has('filters')) {
      queryParams.set('filters', currentUrlParams.get('filters'));
    }
    if (currentUrlParams.has('filterId')) {
      queryParams.set('filterId', currentUrlParams.get('filterId'));
    }
    if (currentUrlParams.has('editFilter')) {
      queryParams.set('editFilter', currentUrlParams.get('editFilter'));
    }

    // Add pagination parameters (only if non-default)
    if (skip > 0) {
      queryParams.set('skip', skip.toString());
    }
    if (limit !== 100) { // Only include limit if it's not the default
      queryParams.set('limit', limit.toString());
    }

    const queryString = queryParams.toString();
    // The path of the view, which can be the one of a relation
    const { pathname, search } = this.props.location;
    const url = queryString ? `${pathname}?${queryString}` : pathname;
    if (url === pathname + search) {
      // The URL stays the same if the default page size replaces a remembered one, so nothing else loads the page
      this.prefetchData(this.props, this.context);
      return;
    }

    // Push new history entry instead of replacing to enable browser back button
    this.props.navigate(url);
  }

  redirectToFirstClass(classList, context) {
    if (!classList.isEmpty()) {
      const classes = Object.keys(classList.toObject());
      classes.sort((a, b) => {
        if (a[0] === '_' && b[0] !== '_') {
          return -1;
        }
        if (b[0] === '_' && a[0] !== '_') {
          return 1;
        }
        return a.toUpperCase() < b.toUpperCase() ? -1 : 1;
      });
      this.props.navigate(generatePath(context || this.context, 'browser/' + classes[0]), {
        replace: true,
      });
    }
  }

  showCreateClass() {
    if (!this.props.schema.data.get('classes')) {
      return;
    }
    this.setState({ showCreateClassDialog: true });
  }

  showAddColumn() {
    this.setState({ showAddColumnDialog: true });
  }

  showRemoveColumn() {
    this.setState({ showRemoveColumnDialog: true });
  }

  showDeleteRows(rows) {
    this.setState({ rowsToDelete: rows });
  }

  showDropClass() {
    this.setState({ showDropClassDialog: true });
  }

  showExport() {
    this.setState({ showExportDialog: true });
  }

  async login(username, password) {
    if (Parse.User.current()) {
      await Parse.User.logOut();
    }

    const currentUser = await Parse.User.logIn(username, password);
    this.setState({ currentUser: currentUser, useMasterKey: false }, () => this.refresh());
  }

  async logout() {
    await Parse.User.logOut();
    this.setState({ currentUser: null, useMasterKey: true }, () => this.refresh());
  }

  toggleMasterKeyUsage() {
    const { useMasterKey } = this.state;
    this.setState({ useMasterKey: !useMasterKey }, () => this.refresh());
  }

  createClass(className) {
    this.props.schema
      .dispatch(ActionTypes.CREATE_CLASS, { className })
      .then(data => {
        this.setState(({ clp, counts }) => ({
          clp: { ...clp, [className]: data.get('CLPs').toJS()[className] },
          counts: { ...counts, [className]: 0 },
        }));
        this.props.navigate(generatePath(this.context, 'browser/' + className));
      })
      .finally(() => {
        this.setState({ showCreateClassDialog: false });
      });
  }

  dropClass(className) {
    this.props.schema.dispatch(ActionTypes.DROP_CLASS, { className }).then(
      () => {
        this.setState({ showDropClassDialog: false });
        delete this.state.clp[className];
        delete this.state.counts[className];
        this.props.navigate(generatePath(this.context, 'browser'));
      },
      error => {
        let msg = typeof error === 'string' ? error : error.message;
        if (msg) {
          msg = msg[0].toUpperCase() + msg.substr(1);
        }

        this.showNote(msg, true);
      }
    );
  }

  exportClass(className) {
    this.context.exportClass(className).finally(() => {
      this.setState({ showExportDialog: false });
    });
  }

  async exportSchema(className, all) {
    try {
      this.showNote('Exporting schema...');
      this.setState({ showExportSchemaDialog: false });
      let schema = [];
      if (all) {
        schema = await Parse.Schema.all();
      } else {
        schema = await new Parse.Schema(className).get();
      }
      const element = document.createElement('a');
      const file = new Blob([JSON.stringify(schema, null, 2)], {
        type: 'application/json',
      });
      element.href = URL.createObjectURL(file);
      element.download = `${all ? 'schema' : className}.json`;
      document.body.appendChild(element); // Required for this to work in FireFox
      element.click();
      document.body.removeChild(element);
    } catch (msg) {
      this.showNote(msg, true);
    }
  }

  newColumn(payload, required) {
    return this.props.schema
      .dispatch(ActionTypes.ADD_COLUMN, payload)
      .then(() => {
        if (required) {
          const requiredCols = [...this.state.requiredColumnFields, name];
          this.setState({
            requiredColumnFields: requiredCols,
          });
        }
      })
      .catch(err => {
        this.showNote(err.message, true);
      });
  }

  addColumn({ type, name, target, required, defaultValue }) {
    const payload = {
      className: this.props.params.className,
      columnType: type,
      name: name,
      targetClass: target,
      required,
      defaultValue,
    };
    this.newColumn(payload, required).finally(() => {
      this.setState({ showAddColumnDialog: false, keepAddingCols: false });
    });
  }

  addColumnAndContinue({ type, name, target, required, defaultValue }) {
    const payload = {
      className: this.props.params.className,
      columnType: type,
      name: name,
      targetClass: target,
      required,
      defaultValue,
    };
    this.newColumn(payload, required).finally(() => {
      // Open the dialog again after it was closed, so that it does not keep its values
      this.setState({ showAddColumnDialog: false, keepAddingCols: false }, () =>
        this.setState({ showAddColumnDialog: true, keepAddingCols: true })
      );
    });
  }

  addRow() {
    if (!this.state.newObject) {
      const relation = this.state.relation;
      this.setState({
        newObject: relation
          ? new Parse.Object(relation.targetClassName)
          : new Parse.Object(this.props.params.className),
      });
    }
  }

  abortAddRow() {
    if (this.state.newObject) {
      this.setState({
        newObject: null,
      });
    }
    if (this.state.markRequiredFieldRow !== 0) {
      this.setState({
        markRequiredFieldRow: 0,
      });
    }
  }

  saveNewRow() {
    const { useMasterKey } = this.state;
    const obj = this.state.newObject;
    if (!obj) {
      return;
    }

    // check if required fields are missing
    const className = this.state.newObject.className;
    const requiredCols = [];
    if (className) {
      const classColumns = this.props.schema.data.get('classes').get(className);
      classColumns.forEach(({ required }, name) => {
        if (name === 'objectId' || (this.state.isUnique && name !== this.state.uniqueField)) {
          return;
        }
        if (required) {
          requiredCols.push(name);
        }
        if (className === '_User' && (name === 'username' || name === 'password')) {
          if (!obj.get('authData')) {
            requiredCols.push(name);
          }
        }
        if (className === '_Role' && (name === 'name' || name === 'ACL')) {
          requiredCols.push(name);
        }
      });
    }
    if (requiredCols.length) {
      for (let idx = 0; idx < requiredCols.length; idx++) {
        const name = requiredCols[idx];
        if (obj.get(name) == null) {
          this.showNote('Please enter all required fields', true);
          this.setState({
            markRequiredFieldRow: -1,
          });
          return;
        }
      }
    }
    if (this.state.markRequiredFieldRow) {
      this.setState({
        markRequiredFieldRow: 0,
      });
    }
    obj.save(null, { useMasterKey }).then(
      objectSaved => {
        const msg = `${objectSaved.className} with id '${objectSaved.id}' created`;
        this.showNote(msg, false);

        const state = { data: this.state.data, showEditRowDialog: false };
        const relation = this.state.relation;
        if (relation) {
          const parent = relation.parent;
          const parentRelation = parent.relation(relation.key);
          parentRelation.add(obj);
          const targetClassName = relation.targetClassName;
          parent.save(null, { useMasterKey }).then(
            () => {
              this.setState({
                newObject: null,
                data: [obj, ...this.state.data],
                relationCount: this.state.relationCount + 1,
                counts: {
                  ...this.state.counts,
                  [targetClassName]: this.getChangedCount(targetClassName, 1),
                },
              });
            },
            error => {
              let msg = typeof error === 'string' ? error : error.message;
              if (msg) {
                msg = msg[0].toUpperCase() + msg.substr(1);
              }
              obj.revert();
              this.setState({ data: this.state.data });
              this.showNote(msg, true);
            }
          );
        } else {
          state.newObject = null;
          if (this.props.params.className === obj.className) {
            this.state.data.unshift(obj);
          }
          this.state.counts[obj.className] = this.getChangedCount(obj.className, 1);
        }

        this.setState(state);
      },
      error => {
        let msg = typeof error === 'string' ? error : error.message;
        if (msg) {
          msg = msg[0].toUpperCase() + msg.substr(1);
        }
        this.showNote(msg, true);
      }
    );
  }

  saveEditCloneRow(rowIndex) {
    let obj;
    if (rowIndex < -1) {
      obj = this.state.editCloneRows[rowIndex + (this.state.editCloneRows.length + 1)];
    }
    if (!obj) {
      return;
    }

    // check if required fields are missing
    const className = this.props.params.className;
    const requiredCols = [];
    if (className) {
      const classColumns = this.props.schema.data.get('classes').get(className);
      classColumns.forEach(({ required }, name) => {
        if (name === 'objectId' || (this.state.isUnique && name !== this.state.uniqueField)) {
          return;
        }
        if (required) {
          requiredCols.push(name);
        }
        if (className === '_User' && (name === 'username' || name === 'password')) {
          if (!obj.get('authData')) {
            requiredCols.push(name);
          }
        }
        if (className === '_Role' && (name === 'name' || name === 'ACL')) {
          requiredCols.push(name);
        }
      });
    }
    if (requiredCols.length) {
      for (let idx = 0; idx < requiredCols.length; idx++) {
        const name = requiredCols[idx];
        if (obj.get(name) == null) {
          this.showNote('Please enter all required fields', true);
          this.setState({
            markRequiredFieldRow: rowIndex,
          });
          return;
        }
      }
    }
    if (this.state.markRequiredFieldRow) {
      this.setState({
        markRequiredFieldRow: 0,
      });
    }

    obj.save(null, { useMasterKey: true }).then(
      objectSaved => {
        const msg = `${objectSaved.className} with id '${objectSaved.id}' created`;
        this.showNote(msg, false);

        const state = {
          data: this.state.data,
          editCloneRows: this.state.editCloneRows,
        };
        state.editCloneRows = state.editCloneRows.filter(
          cloneObj => cloneObj._localId !== obj._localId
        );
        if (state.editCloneRows.length === 0) {
          state.editCloneRows = null;
        }
        if (this.props.params.className === obj.className) {
          this.state.data.unshift(obj);
        }
        this.state.counts[obj.className] = this.getChangedCount(obj.className, 1);
        this.setState(state);
      },
      error => {
        let msg = typeof error === 'string' ? error : error.message;
        if (msg) {
          msg = msg[0].toUpperCase() + msg.substr(1);
        }

        this.showNote(msg, true);
      }
    );
  }

  abortEditCloneRow(rowIndex) {
    let obj;
    if (rowIndex < -1) {
      obj = this.state.editCloneRows[rowIndex + (this.state.editCloneRows.length + 1)];
    }
    if (!obj) {
      return;
    }
    const state = { editCloneRows: this.state.editCloneRows };
    state.editCloneRows = state.editCloneRows.filter(
      cloneObj => cloneObj._localId !== obj._localId
    );
    if (state.editCloneRows.length === 0) {
      state.editCloneRows = null;
    }
    this.setState(state);
  }

  addRowWithModal() {
    this.addRow();
    this.selectRow(undefined, true);
    this.showEditRowDialog();
  }

  cancelPendingEditRows() {
    this.setState({
      editCloneRows: null,
    });
  }

  addEditCloneRows(cloneRows) {
    this.setState({
      editCloneRows: cloneRows,
    });
  }

  removeColumn(name) {
    const payload = {
      className: this.props.params.className,
      name: name,
    };
    this.props.schema.dispatch(ActionTypes.DROP_COLUMN, payload).finally(() => {
      const state = { showRemoveColumnDialog: false };
      if (this.state.ordering === name || this.state.ordering === '-' + name) {
        state.ordering = '-createdAt';
      }
      this.setState(state);
    });
  }

  // The row count of a class after rows were added or removed, which stays unknown if the class is not counted
  getChangedCount(className, change) {
    const count = this.state.counts[className];
    return count === undefined ? undefined : count + change;
  }

  // What is shown in place of the row count of a class that is not known: "?" if counting it failed, "..." otherwise
  getUnknownCount(className) {
    return this.state.failedCounts[className] ? '?' : '...';
  }

  async handleFetchedSchema() {
    // Counting the classes after the data browser was left would direct the requests of the opened page to this app
    if (this._isUnmounted) {
      return;
    }
    const app = this.context;
    // Read from the store, as the props can be behind and the response can be of an app that was opened before
    const data = getStore('Schema').getData(app);
    const classes = data.get('classes');
    const clps = data.get('CLPs');
    if (clps) {
      this.setState({ clp: clps.toJS() });
    }
    if (this.state.computingClassCounts === false && classes) {
      // The classes that could not be counted are counted again as well
      this.setState({ computingClassCounts: true, failedCounts: {} });
      const request = ++this.lastCountRequest;

      const promises = [];
      for (const parseClass of classes) {
        const [className] = parseClass;
        const promise = app.getClassCount(className).then(
          count => {
            // Another app can be opened while the classes are counted
            if (request !== this.lastCountRequest) {
              return;
            }
            this.setState(prevState => ({
              counts: {
                ...prevState.counts,
                [className]: count
              }
            }));
          },
          error => {
            if (request === this.lastCountRequest) {
              this.setState(prevState => ({ failedCounts: { ...prevState.failedCounts, [className]: true } }));
            }
            throw error;
          }
        );
        promises.push(promise);
      }

      try {
        await Promise.all(promises);
      } catch (error) {
        // A rejected getClassCount must not abort the reset below: otherwise
        // computingClassCounts stays latched true and the guard above blocks all
        // future count updates (permanent deadlock).
        console.error('Failed to fetch class counts', error);
      } finally {
        if (request === this.lastCountRequest) {
          this.setState({ computingClassCounts: false });
        }
      }
    }
  }

  getAllClassesSchema(allClasses, allClassesData) {
    const schemaSimplifiedData = {};
    allClasses.forEach(className => {
      const classSchema = allClassesData.get(className);
      if (classSchema) {
        schemaSimplifiedData[className] = {};
        classSchema.forEach(({ type, targetClass }, col) => {
          schemaSimplifiedData[className][col] = {
            type,
            targetClass,
          };
        });
      }
    });
    return schemaSimplifiedData;
  }

  async refresh() {
    if (Object.keys(this.state.selection).length > 0) {
      if (!window.confirm(SELECTED_ROWS_MESSAGE)) {
        return false;
      }
    }
    const relation = this.state.relation;
    const prevFilters = this.state.filters || new List();
    const initialState = {
      data: null,
      newObject: null,
      lastMax: -1,
      selection: {},
      editCloneRows: null,
    };
    if (this.props.params.relationName) {
      this.setState(initialState);
      if (this.isRelationOfURL(relation)) {
        // The URL has the filters that are loading, and stays the same so that the history doesn't change
        this.fetchRelation(relation, this.extractFiltersFromQuery(this.props, relation.targetClassName));
      } else {
        this.prefetchData(this.props, this.context);
      }
    } else {
      this.setState({
        ...initialState,
        relation: null,
      });
      this.fetchData(this.props.params.className, prevFilters);
    }
    return true;
  }

  async refreshObjects(objectIds) {
    const { useMasterKey } = this.state;
    const className = this.getListedClassName();
    const query = queryByIds(className, objectIds);
    this.excludeFields(query, className);
    try {
      const freshObjects = await query.find({ useMasterKey });
      const freshMap = {};
      freshObjects.forEach(obj => {
        freshMap[obj.id] = obj;
      });
      this.setState(({ data }) =>
        // There are no rows to refresh while the table loads
        data ? { data: data.map(obj => freshMap[obj.id] || obj) } : null
      );
    } catch (e) {
      this.showNote(e.message, true);
    }
  }

  toggleReloadDataTableAfterScript() {
    this.setState(prevState => {
      const newValue = !prevState.reloadDataTableAfterScript;
      window.localStorage?.setItem('reloadDataTableAfterScript', newValue);
      return { reloadDataTableAfterScript: newValue };
    });
  }

  async fetchParseData(source, filters) {
    if (this.currentQuery) {
      this.currentQuery.cancel();
    }

    const { useMasterKey, skip, limit } = this.state;
    this.setState({
      data: null,
    });
    const query = await queryFromFilters(source, filters);
    const sortDir = this.state.ordering[0] === '-' ? '-' : '+';
    const field = this.state.ordering.substr(sortDir === '-' ? 1 : 0);

    if (sortDir === '-') {
      query.descending(field);
    } else {
      query.ascending(field);
    }
    query.skip(skip);
    query.limit(limit);

    localStorage?.setItem('browserLimit', limit);

    this.excludeFields(query, source);
    this.currentQuery = query;
    let promise = query.find({ useMasterKey });
    let isUnique = false;
    let uniqueField = null;
    filters.forEach(async filter => {
      if (filter.get('constraint') == 'unique') {
        const field = filter.get('field');
        promise = query.distinct(field);
        isUnique = true;
        uniqueField = field;
      }
    });
    this.setState({ isUnique, uniqueField });

    const data = await promise;
    return data;
  }

  excludeFields(query, className) {
    let columns = ColumnPreferences.getPreferences(this.context.applicationId, className);
    if (columns) {
      columns = columns.filter(clmn => !clmn.visible).map(clmn => clmn.name);
      for (const columnsKey in columns) {
        query.exclude(columns[columnsKey]);
      }
      ColumnPreferences.updateCachedColumns(this.context.applicationId, className);
    }
  }

  async fetchParseDataCount(source, filters) {
    const query = await queryFromFilters(source, filters);
    const { useMasterKey } = this.state;
    const count = await query.count({ useMasterKey });
    return count;
  }

  // The number of objects that match the filters, or of the values if only unique ones are listed
  async fetchFilteredCount(source, filters, data) {
    return this.state.isUnique ? data.length : await this.fetchParseDataCount(source, filters);
  }

  async fetchData(source, filters = new List()) {
    this.loadingFilters = JSON.stringify(filters.toJSON());
    try {
      const data = await this.fetchParseData(source, filters);
      if (this.loadingFilters !== JSON.stringify(filters.toJSON())) {
        return;
      }

      const filteredCounts = { ...this.state.filteredCounts };
      if (filters.size > 0) {
        filteredCounts[source] = await this.fetchFilteredCount(source, filters, data);
      } else {
        delete filteredCounts[source];
      }
      this.setState({
        data: data,
        filters,
        lastMax: this.state.limit,
        filteredCounts: filteredCounts,
      });
    } catch (error) {
      const msg = typeof error === 'string' ? error : error.message;
      this.setState({
        data: [],
        filters,
        lastMax: this.state.limit,
      });
      this.showNote(msg, true);
    }
  }

  async fetchRelation(relation, filters = new List()) {
    // Only the last request changes the table, because the filters, order or page can change meanwhile
    const request = ++this.lastRelationRequest;
    try {
      const data = await this.fetchParseData(relation, filters);
      const relationCount =
        filters.size > 0
          ? await this.fetchFilteredCount(relation, filters, data)
          : await this.fetchRelationCount(relation);
      if (request !== this.lastRelationRequest) {
        return;
      }
      this.setState({
        relation,
        relationCount,
        selection: {},
        data,
        filters,
        lastMax: this.state.limit,
      });
    } catch (error) {
      if (request !== this.lastRelationRequest) {
        return;
      }
      const msg = typeof error === 'string' ? error : error.message;
      this.setState({
        data: [],
        filters,
        lastMax: this.state.limit,
      });
      this.showNote(msg, true);
    }
  }

  async fetchRelationCount(relation) {
    return await this.context.getRelationCount(relation);
  }

  async fetchNextPage() {
    if (!this.state.data || this.state.isUnique) {
      return null;
    }
    const className = this.props.params.className;
    const source = this.state.relation || className;
    let query = await queryFromFilters(source, this.state.filters);
    if (this.state.ordering !== '-createdAt') {
      // Construct complex pagination query
      const equalityQuery = queryFromFilters(source, this.state.filters);
      let field = this.state.ordering;
      let ascending = true;
      let comp = this.state.data[this.state.data.length - 1].get(field);
      if (field === 'objectId' || field === '-objectId') {
        comp = this.state.data[this.state.data.length - 1].id;
      }
      if (field[0] === '-') {
        field = field.substr(1);
        query.lessThan(field, comp);
        ascending = false;
      } else {
        query.greaterThan(field, comp);
      }
      if (field === 'createdAt') {
        equalityQuery.greaterThan(
          'createdAt',
          this.state.data[this.state.data.length - 1].get('createdAt')
        );
      } else {
        equalityQuery.lessThan(
          'createdAt',
          this.state.data[this.state.data.length - 1].get('createdAt')
        );
        equalityQuery.equalTo(field, comp);
      }
      query = Parse.Query.or(query, equalityQuery);
      if (ascending) {
        query.ascending(this.state.ordering);
      } else {
        query.descending(this.state.ordering.substr(1));
      }
    } else {
      query.lessThan('createdAt', this.state.data[this.state.data.length - 1].get('createdAt'));
      query.addDescending('createdAt');
    }
    query.limit(this.state.limit);
    this.excludeFields(query, source);

    const { useMasterKey } = this.state;
    query.find({ useMasterKey }).then(nextPage => {
      if (className === this.props.params.className) {
        this.setState(state => ({
          data: state.data.concat(nextPage),
        }));
      }
    }).catch(error => {
      const msg = typeof error === 'string' ? error : error.message;
      this.showNote(msg, true);
    });
    this.setState({ lastMax: this.state.lastMax + this.state.limit });
  }

  updateFilters(filters) {
    // Check if there are selected rows
    if (Object.keys(this.state.selection).length > 0) {
      if (!window.confirm(SELECTED_ROWS_MESSAGE)) {
        return;
      }
    }

    const relation = this.state.relation;
    if (relation) {
      this.setRelation(relation, filters);
    } else {
      const source = this.props.params.className;
      const _filters = JSON.stringify(filters.toJSON());

      // Preserve filterId from current URL if it exists
      const currentUrlParams = new URLSearchParams(window.location.search);
      const currentFilterId = currentUrlParams.get('filterId');

      // Build query parameters
      const queryParams = new URLSearchParams();

      if (filters.size > 0) {
        queryParams.set('filters', _filters);
      }

      // Preserve filterId if it exists in current URL
      if (currentFilterId) {
        queryParams.set('filterId', currentFilterId);
      }

      // Preserve pagination if not default (skip is reset to 0 when filters change)
      if (this.state.limit !== 100) {
        queryParams.set('limit', this.state.limit.toString());
      }

      const queryString = queryParams.toString();
      const url = queryString ? `browser/${source}?${queryString}` : `browser/${source}`;

      // filters param change is making the fetch call
      this.props.navigate(generatePath(this.context, url));
    }
  }

  async saveFilters(filters, name, relativeDate, filterId = null) {
    const jsonFilters = filters.toJSON();
    if (relativeDate && jsonFilters?.length) {
      for (let i = 0; i < jsonFilters.length; i++) {
        const filter = jsonFilters[i];
        const compareTo = filter.get('compareTo');
        if (compareTo?.__type === 'Date') {
          compareTo.__type = 'RelativeDate';
          const now = new Date();
          const date = new Date(compareTo.iso);
          const diff = date.getTime() - now.getTime();
          compareTo.value = Math.floor(diff / 1000);
          delete compareTo.iso;
          filter.set('compareTo', compareTo);
          jsonFilters[i] = filter;
        }
      }
    }

    const _filters = JSON.stringify(jsonFilters);
    const className = this.getListedClassName();

    // Use server-loaded filters from state if available, otherwise fallback to local storage
    const existingFilters = this.state.classFilters[className] || [];

    const preferences = ClassPreferences.getPreferences(
      this.context.applicationId,
      className
    );

    // Initialize preferences.filters from state if needed
    if (!preferences.filters) {
      preferences.filters = [];
    }

    // Merge server filters into preferences for the update logic
    // Use server filters as source of truth
    const serverFilterIds = new Set(existingFilters.filter(f => f.id).map(f => f.id));
    const localOnlyFilters = preferences.filters.filter(f => !f.id || !serverFilterIds.has(f.id));
    preferences.filters = [...existingFilters, ...localOnlyFilters];

    let newFilterId = filterId;

    if (filterId && filterId.startsWith('legacy:')) {
      // Handle legacy filter update by converting to modern filter
      const legacyFilterName = filterId.substring(7); // Remove 'legacy:' prefix
      const existingLegacyFilterIndex = preferences.filters.findIndex(filter =>
        !filter.id && filter.name === legacyFilterName
      );

      if (existingLegacyFilterIndex !== -1) {
        // Convert legacy filter to modern filter by adding an ID
        newFilterId = crypto.randomUUID();
        preferences.filters[existingLegacyFilterIndex] = {
          name,
          id: newFilterId,
          filter: _filters,
        };
      } else {
        // Legacy filter not found, create new one
        newFilterId = crypto.randomUUID();
        preferences.filters.push({
          name,
          id: newFilterId,
          filter: _filters,
        });
      }
    } else if (filterId) {
      // Update existing filter
      const existingFilterIndex = preferences.filters.findIndex(filter => filter.id === filterId);
      if (existingFilterIndex !== -1) {
        preferences.filters[existingFilterIndex] = {
          name,
          id: filterId,
          filter: _filters,
        };
      } else {
        // Fallback: if filter not found, create new one
        newFilterId = crypto.randomUUID();
        preferences.filters.push({
          name,
          id: newFilterId,
          filter: _filters,
        });
      }
    } else {
      // Check if this is updating an existing filter by name and content match
      // (legacy filters get auto-assigned UUIDs when read, so we match by content)
      const existingFilterIndex = preferences.filters.findIndex(filter =>
        filter.name === name && filter.filter === _filters
      );

      if (existingFilterIndex !== -1) {
        // Update existing filter, keeping its ID
        newFilterId = preferences.filters[existingFilterIndex].id;
        preferences.filters[existingFilterIndex] = {
          name,
          id: newFilterId,
          filter: _filters,
        };
      } else {
        // Create new filter
        newFilterId = crypto.randomUUID();
        preferences.filters.push({
          name,
          id: newFilterId,
          filter: _filters,
        });
      }
    }

    // Use FilterPreferencesManager if available, otherwise fallback to local storage
    if (this.filterPreferencesManager) {
      const filterToSave = {
        id: newFilterId,
        name,
        className: className,
        filter: _filters,
      };
      await this.filterPreferencesManager.saveFilter(
        this.context.applicationId,
        className,
        filterToSave,
        preferences.filters
      );
    } else {
      // Fallback to local storage
      ClassPreferences.updatePreferences(
        preferences,
        this.context.applicationId,
        className
      );
    }

    // Reload filters for this class to update the sidebar
    await this.reloadClassFilters(className);

    super.forceUpdate();

    // Return the filter ID for new filters so the caller can apply them
    return newFilterId;
  }

  async reloadClassFilters(className) {
    if (!this.filterPreferencesManager) {
      return;
    }

    try {
      const filters = await this.filterPreferencesManager.getFilters(
        this.context.applicationId,
        className
      );
      this.setState(prevState => ({
        classFilters: {
          ...prevState.classFilters,
          [className]: filters || []
        }
      }));
    } catch (error) {
      console.error(`Failed to reload filters for class ${className}:`, error);
    }
  }

  async deleteFilter(filterIdOrObject) {
    const className = this.getListedClassName();
    const preferences = ClassPreferences.getPreferences(
      this.context.applicationId,
      className
    );

    if (preferences.filters) {
      // Try to find by ID first (modern approach)
      let updatedFilters = preferences.filters.filter(filter => filter.id !== filterIdOrObject);

      // If no filter was removed (ID not found), use fallback method
      if (updatedFilters.length === preferences.filters.length && filterIdOrObject) {
        // Fallback: try to find by comparing the entire filter object if filterIdOrObject is actually a filter object
        if (typeof filterIdOrObject === 'object') {
          let i = preferences.filters.length;
          updatedFilters = [...preferences.filters];
          while (i--) {
            const item = updatedFilters[i];
            if (JSON.stringify(item) === JSON.stringify(filterIdOrObject)) {
              updatedFilters.splice(i, 1);
            }
          }
        }
      }

      // Use FilterPreferencesManager if available, otherwise fallback to local storage
      if (this.filterPreferencesManager) {
        await this.filterPreferencesManager.deleteFilter(
          this.context.applicationId,
          className,
          filterIdOrObject,
          updatedFilters
        );
      } else {
        // Fallback to local storage
        ClassPreferences.updatePreferences(
          { ...preferences, filters: updatedFilters },
          this.context.applicationId,
          className
        );
      }
    }

    // Reload filters for this class to update the sidebar
    await this.reloadClassFilters(className);

    super.forceUpdate();
  }

  editFilter(className, filterData) {
    // Navigate to the class with the filter loaded for editing
    const { id, filter } = filterData;

    // Build URL with filter parameters for editing
    const urlParams = new URLSearchParams();
    urlParams.set('filters', filter);
    if (id) {
      urlParams.set('filterId', id);
    }

    // Add edit mode parameter to indicate we want to edit without loading data
    urlParams.set('editFilter', 'true');

    const url = `browser/${className}?${urlParams.toString()}`;

    // Navigate to the URL which will trigger the filter dialog to open in edit mode
    this.props.navigate(generatePath(this.context, url));
  }

  updateOrdering(ordering) {
    const { relation } = this.state;
    const { className, relationName } = this.props.params;
    // The order is saved first, so that a relation that loads after a step in the history is sorted by it
    ColumnPreferences.getColumnSort(ordering, this.context.applicationId, className);
    if (relationName && !this.isRelationOfURL(relation)) {
      this.prefetchData(this.props, this.context);
      return;
    }
    // While the table loads, only the URL has the current filters
    const filters = this.extractFiltersFromQuery(
      this.props,
      relation ? relation.targetClassName : className
    );
    this.setState(
      {
        ordering: ordering,
        selection: {},
      },
      () =>
        relation ? this.fetchRelation(relation, filters) : this.fetchData(className, filters)
    );
  }

  getRelationURL() {
    const relation = this.state.relation;
    const className = relation.parent.className;
    const entityId = relation.parent.id;
    const relationName = relation.key;
    return generatePath(this.context, `browser/${className}/${entityId}/${relationName}`);
  }

  setRelation(relation, filters) {
    this.setState(
      {
        relation: relation,
        data: null,
      },
      () => {
        // Preserve filterId from current URL if it exists
        const currentUrlParams = new URLSearchParams(window.location.search);
        const currentFilterId = currentUrlParams.get('filterId');

        let url = this.getRelationURL();
        if (filters && filters.size) {
          const queryParams = new URLSearchParams();
          queryParams.set('filters', JSON.stringify(filters.toJSON()));

          // Preserve filterId if it exists in current URL
          if (currentFilterId) {
            queryParams.set('filterId', currentFilterId);
          }

          url = `${url}?${queryParams.toString()}`;
        }

        this.props.navigate(url);
      }
    );
    this.fetchRelation(relation, filters);
  }

  handlePointerClick({ className, id, field = 'objectId' }) {
    const filters = JSON.stringify([
      {
        field,
        constraint: 'eq',
        compareTo: id,
      },
    ]);
    this.props.navigate(
      generatePath(this.context, `browser/${className}?filters=${encodeURIComponent(filters)}`)
    );

    this.setState({
      skip: 0,
    });
  }

  handlePointerCmdClick({ className, id, field = 'objectId' }) {
    const filters = JSON.stringify([
      {
        field,
        constraint: 'eq',
        compareTo: id,
      },
    ]);
    window.open(
      generatePath(
        this.context,
        `browser/${className}?filters=${encodeURIComponent(filters)}`,
        true
      ),
      '_blank'
    );
  }

  handleCLPChange(clp) {
    // Return the chained promise (rather than a discarded side-effect chain) so
    // the caller's .then/.catch covers both the dispatch and handleFetchedSchema,
    // and a dispatch rejection can't leak as an unhandled rejection.
    return this.props.schema
      .dispatch(ActionTypes.SET_CLP, {
        className: this.props.params.className,
        clp,
      })
      .then(data => {
        this.handleFetchedSchema();
        return data;
      });
  }

  updateRow(row, attr, value) {
    const isNewObject = row === -1;
    const isEditCloneObj = row < -1;
    let obj = isNewObject ? this.state.newObject : this.state.data[row];
    if (isEditCloneObj) {
      obj = this.state.editCloneRows[row + (this.state.editCloneRows.length + 1)];
    }
    if (!obj) {
      return;
    }
    const prev = obj.get(attr);
    if (value === prev) {
      return;
    }
    if (value === undefined) {
      obj.unset(attr);
    } else {
      obj.set(attr, value);
    }

    if (isNewObject) {
      this.setState({
        isNewObject: obj,
      });
      return;
    }
    if (isEditCloneObj) {
      const editObjIndex = row + (this.state.editCloneRows.length + 1);
      const cloneRows = [...this.state.editCloneRows];
      cloneRows.splice(editObjIndex, 1, obj);
      this.setState({
        editCloneRows: cloneRows,
      });
      return;
    }

    const { useMasterKey } = this.state;
    obj.save(null, { useMasterKey }).then(
      objectSaved => {
        const msg = `${objectSaved.className} with id '${objectSaved.id}' updated`;
        this.showNote(msg, false);

        const state = {
          data: this.state.data,
          editCloneRows: this.state.editCloneRows,
        };

        if (isNewObject) {
          const relation = this.state.relation;
          if (relation) {
            const parent = relation.parent;
            const parentRelation = parent.relation(relation.key);
            parentRelation.add(obj);
            const targetClassName = relation.targetClassName;
            parent.save(null, { useMasterKey: true }).then(
              () => {
                this.setState({
                  newObject: null,
                  data: [obj, ...this.state.data],
                  relationCount: this.state.relationCount + 1,
                  counts: {
                    ...this.state.counts,
                    [targetClassName]: this.state.counts[targetClassName] + 1,
                  },
                });
              },
              error => {
                let msg = typeof error === 'string' ? error : error.message;
                if (msg) {
                  msg = msg[0].toUpperCase() + msg.substr(1);
                }
                obj.set(attr, prev);
                this.setState({ data: this.state.data });
                this.showNote(msg, true);
              }
            );
          } else {
            state.newObject = null;
            if (this.props.params.className === obj.className) {
              this.state.data.unshift(obj);
            }
            this.state.counts[obj.className] += 1;
          }
        }
        if (isEditCloneObj) {
          state.editCloneRows = state.editCloneRows.filter(
            cloneObj => cloneObj._localId !== obj._localId
          );
          if (state.editCloneRows.length === 0) {
            state.editCloneRows = null;
          }
          if (this.props.params.className === obj.className) {
            this.state.data.unshift(obj);
          }
          this.state.counts[obj.className] += 1;
        }
        this.setState(state);
      },
      error => {
        let msg = typeof error === 'string' ? error : error.message;
        if (msg) {
          msg = msg[0].toUpperCase() + msg.substr(1);
        }
        if (!isNewObject && !isEditCloneObj) {
          obj.set(attr, prev);
          this.setState({ data: this.state.data });
        }

        this.showNote(msg, true);
      }
    );
  }

  deleteRows(rows) {
    this.setState({ rowsToDelete: null, selection: {} });
    const className = this.props.params.className;
    if (!this.state.relation && rows['*']) {
      this.context.clearCollection(className).then(() => {
        if (this.props.params.className === className) {
          this.state.counts[className] = 0;
          this.setState({
            data: [],
            lastMax: this.state.limit,
            selection: {},
          });
        }
      });
    } else {
      const indexes = [];
      const toDelete = [];
      const seeking = Object.keys(rows).length;
      for (let i = 0; i < this.state.data.length && indexes.length < seeking; i++) {
        const obj = this.state.data[i];
        if (!obj || !obj.id) {
          continue;
        }
        if (rows[obj.id]) {
          indexes.push(i);
          toDelete.push(this.state.data[i]);
        }
      }

      const toDeleteObjectIds = [];
      toDelete.forEach(obj => {
        toDeleteObjectIds.push(obj.id);
      });

      const { useMasterKey } = this.state;
      const relation = this.state.relation;
      if (relation && toDelete.length) {
        relation.remove(toDelete);
        relation.parent.save(null, { useMasterKey }).then(() => {
          if (this.state.relation === relation) {
            for (let i = 0; i < indexes.length; i++) {
              this.state.data.splice(indexes[i] - i, 1);
            }
            this.setState({
              relationCount: this.state.relationCount - toDelete.length,
            });
          }
        });
      } else if (toDelete.length) {
        Parse.Object.destroyAll(toDelete, { useMasterKey }).then(
          () => {
            let deletedNote;

            if (toDeleteObjectIds.length == 1) {
              deletedNote = `${className} with id '${toDeleteObjectIds[0]}' deleted`;
            } else {
              deletedNote = `${toDeleteObjectIds.length} ${className} objects deleted`;
            }

            this.showNote(deletedNote, false);

            if (this.props.params.className === className) {
              for (let i = 0; i < indexes.length; i++) {
                this.state.data.splice(indexes[i] - i, 1);
              }
              this.state.counts[className] = this.getChangedCount(className, -indexes.length);

              // If after deletion, the remaining elements on the table is lesser than the maximum allowed elements
              // we fetch more data to fill the table
              if (this.state.data.length < this.state.limit) {
                this.prefetchData(this.props, this.context);
              } else {
                this.forceUpdate();
              }
            }
          },
          error => {
            let errorDeletingNote = null;

            if (error.code === Parse.Error.AGGREGATE_ERROR) {
              if (error.errors.length == 1) {
                errorDeletingNote = `Error deleting ${className} with id '${error.errors[0].object.id}'`;
              } else if (error.errors.length < toDeleteObjectIds.length) {
                errorDeletingNote = `Error deleting ${error.errors.length} out of ${toDeleteObjectIds.length} ${className} objects`;
              } else {
                errorDeletingNote = `Error deleting all ${error.errors.length} ${className} objects`;
              }
            } else {
              if (toDeleteObjectIds.length == 1) {
                errorDeletingNote = `Error deleting ${className} with id '${toDeleteObjectIds[0]}'`;
              } else {
                errorDeletingNote = `Error deleting ${toDeleteObjectIds.length} ${className} objects`;
              }
            }

            this.showNote(errorDeletingNote, true);
          }
        );
      }
    }
  }

  selectRow(id, checked) {
    this.setState(({ selection }) => {
      if (checked) {
        selection[id] = true;
      } else {
        delete selection[id];
      }
      return { selection };
    });
  }

  hasExtras() {
    return !!(
      this.state.showCreateClassDialog ||
      this.state.showAddColumnDialog ||
      this.state.showRemoveColumnDialog ||
      this.state.showDropClassDialog ||
      this.state.showExportDialog ||
      this.state.showExportSchema ||
      this.state.rowsToDelete ||
      this.state.showAttachRowsDialog ||
      this.state.showAttachSelectedRowsDialog ||
      this.state.showCloneSelectedRowsDialog ||
      this.state.showEditRowDialog ||
      this.state.showPermissionsDialog ||
      this.state.showExportSelectedRowsDialog ||
      this.state.showImportDialog ||
      this.state.showAddToConfigDialog
    );
  }

  showAttachRowsDialog() {
    this.setState({
      showAttachRowsDialog: true,
    });
  }

  cancelAttachRows() {
    this.setState({
      showAttachRowsDialog: false,
    });
  }

  async confirmAttachRows(objectIds) {
    if (!objectIds || !objectIds.length) {
      throw 'No objectId passed';
    }
    const { useMasterKey } = this.state;
    const relation = this.state.relation;
    const parent = relation.parent;
    let objects = await queryByIds(relation.targetClassName, objectIds).find({ useMasterKey });
    const missedObjectsCount = objectIds.length - objects.length;
    if (missedObjectsCount) {
      const missedObjects = [];
      objectIds.forEach(objectId => {
        const object = objects.find(x => x.id === objectId);
        if (!object) {
          missedObjects.push(objectId);
        }
      });
      const errorSummary = `${
        missedObjectsCount === 1 ? 'The object is' : `${missedObjectsCount} Objects are`
      } not retrieved:`;
      throw `${errorSummary} ${JSON.stringify(missedObjects)}`;
    }
    parent.relation(relation.key).add(objects);
    await parent.save(null, { useMasterKey });
    // remove duplication
    this.state.data.forEach(
      origin => (objects = objects.filter(object => object.id !== origin.id))
    );
    this.setState({
      data: [...objects, ...this.state.data],
      relationCount: this.state.relationCount + objects.length,
      showAttachRowsDialog: false,
    });
  }

  showAttachSelectedRowsDialog() {
    this.setState({
      showAttachSelectedRowsDialog: true,
    });
  }

  cancelAttachSelectedRows() {
    this.setState({
      showAttachSelectedRowsDialog: false,
    });
  }

  showExecuteScriptRowsDialog() {
    this.setState({
      showExecuteScriptRowsDialog: true,
    });
  }

  cancelExecuteScriptRowsDialog() {
    this.setState({
      showExecuteScriptRowsDialog: false,
    });
  }

  async confirmAttachSelectedRows(
    className,
    targetObjectId,
    relationName,
    objectIds,
    targetClassName
  ) {
    const { useMasterKey } = this.state;
    const parentQuery = new Parse.Query(className);
    const parent = await parentQuery.get(targetObjectId, { useMasterKey });
    const query = queryByIds(targetClassName || this.props.params.className, objectIds);
    const objects = await query.find({ useMasterKey });
    parent.relation(relationName).add(objects);
    await parent.save(null, { useMasterKey });
    this.setState({
      selection: {},
    });
  }

  handleScriptModalResponse({ response, script, className, objectIds }) {
    this.setState({
      showExecuteScriptRowsDialog: false,
      scriptResponseModal: {
        form: response.form,
        payload: response.payload,
        script,
        className,
        objectIds,
      },
    });
  }

  cancelScriptResponseModal() {
    this.setState({ scriptResponseModal: null });
  }

  confirmScriptResponseModal(formData) {
    const { form, payload, script, className, objectIds } = this.state.scriptResponseModal;
    this.setState({ scriptResponseModal: null, selection: {} });
    executeScriptCallback(
      form.cloudCodeFunction || script.cloudCodeFunction,
      className,
      objectIds,
      payload,
      formData,
      this.showNote,
      this.state.reloadDataTableAfterScript ? this.refresh : null,
      this.state.reloadDataTableAfterScript ? null : (ids) => this.dataBrowserRef.current?.handleRefreshObjects(ids)
    );
  }

  async confirmExecuteScriptRows(script) {
    const batchSize = script.executionBatchSize || 1;
    const className = this.getListedClassName();
    try {
      const objects = Object.keys(this.state.selection).map(key =>
        Parse.Object.extend(className).createWithoutData(key)
      );

      // Probe first object for modal response
      const probeResponse = await Parse.Cloud.run(
        script.cloudCodeFunction,
        { object: objects[0].toPointer() },
        { useMasterKey: true }
      ).catch(error => ({ __probeError: error }));

      if (isFormResponse(probeResponse)) {
        this.handleScriptModalResponse({
          response: probeResponse,
          script,
          className: className,
          objectIds: objects.map(o => o.id),
        });
        return;
      }

      // Handle probe result for first object
      this.setState(prevState => ({
        processedScripts: prevState.processedScripts + 1,
      }));

      if (probeResponse?.__probeError) {
        const error = probeResponse.__probeError;
        const errorMessage = `Error running script "${script.title}" on "${objects[0].id}": ${error.message}`;
        this.showNote(errorMessage, true);
      } else {
        const note =
          (typeof probeResponse === 'object' ? JSON.stringify(probeResponse) : probeResponse) ||
          `Ran script "${script.title}" on "${objects[0].id}".`;
        this.showNote(note);
      }

      // Continue with remaining objects
      const remainingObjects = objects.slice(1);
      if (remainingObjects.length === 0) {
        const objectIds = objects.map(obj => obj.id);
        if (this.state.reloadDataTableAfterScript) {
          this.setState(
            { selection: {}, showExecuteScriptRowsDialog: false },
            () => this.refresh()
          );
        } else {
          this.setState(
            { selection: {}, showExecuteScriptRowsDialog: false },
            () => this.dataBrowserRef.current?.handleRefreshObjects(objectIds)
          );
        }
        return;
      }

      let totalErrorCount = probeResponse?.__probeError ? 1 : 0;
      let batchCount = 0;
      const totalBatchCount = Math.ceil(remainingObjects.length / batchSize) + 1;

      for (let i = 0; i < remainingObjects.length; i += batchSize) {
        batchCount++;
        const batch = remainingObjects.slice(i, i + batchSize);
        const promises = batch.map(object =>
          Parse.Cloud.run(
            script.cloudCodeFunction,
            { object: object.toPointer() },
            { useMasterKey: true }
          )
            .then(response => ({
              objectId: object.id,
              response,
            }))
            .catch(error => ({
              objectId: object.id,
              error,
            }))
        );

        const results = await Promise.all(promises);

        let batchErrorCount = 0;
        results.forEach(({ objectId, response, error }) => {
          this.setState(prevState => ({
            processedScripts: prevState.processedScripts + 1,
          }));

          if (error) {
            batchErrorCount += 1;
            const errorMessage = `Error running script "${script.title}" on "${objectId}": ${error.message}`;
            this.showNote(errorMessage, true);
            console.error(errorMessage, error);
          } else {
            const note =
              (typeof response === 'object' ? JSON.stringify(response) : response) ||
              `Ran script "${script.title}" on "${objectId}".`;
            this.showNote(note);
          }
        });

        totalErrorCount += batchErrorCount;

        if (objects.length > 1) {
          this.showNote(
            `Ran script "${script.title}" on ${batch.length} objects in batch ${batchCount + 1}/${totalBatchCount} with ${batchErrorCount} errors.`,
            batchErrorCount > 0
          );
        }
      }

      if (objects.length > 1) {
        this.showNote(
          `Ran script "${script.title}" on ${objects.length} objects in ${batchCount + 1} batches with ${totalErrorCount} errors.`,
          totalErrorCount > 0
        );
      }
      const objectIds = objects.map(obj => obj.id);
      if (this.state.reloadDataTableAfterScript) {
        this.setState(
          { selection: {}, showExecuteScriptRowsDialog: false },
          () => this.refresh()
        );
      } else {
        this.setState(
          { selection: {}, showExecuteScriptRowsDialog: false },
          () => this.dataBrowserRef.current?.handleRefreshObjects(objectIds)
        );
      }
    } catch (e) {
      this.showNote(e.message, true);
      console.log(`Could not run ${script.title}: ${e}`);
    } finally {
      this.setState({
        processedScripts: 0,
      });
    }
  }

  showCloneSelectedRowsDialog() {
    this.setState({
      showCloneSelectedRowsDialog: true,
    });
  }

  cancelCloneSelectedRows() {
    this.setState({
      showCloneSelectedRowsDialog: false,
    });
  }

  async confirmCloneSelectedRows() {
    const { useMasterKey } = this.state;
    const objectIds = [];
    for (const objectId in this.state.selection) {
      objectIds.push(objectId);
    }
    const className = this.props.params.className;
    const objects = await queryByIds(className, objectIds).find({ useMasterKey });
    const toClone = [];
    for (const object of objects) {
      const clonedObj = object.clone();
      if (className === '_User') {
        clonedObj.set('username', undefined);
        clonedObj.set('authData', undefined);
      }
      toClone.push(clonedObj);
    }
    try {
      await Parse.Object.saveAll(toClone, { useMasterKey });
      this.setState({
        selection: {},
        data: [...toClone, ...this.state.data],
        showCloneSelectedRowsDialog: false,
        counts: {
          ...this.state.counts,
          [className]: this.getChangedCount(className, toClone.length),
        },
      });
    } catch (error) {
      //for duplicate, username missing or required field missing errors
      if (error.code === 137 || error.code === 200 || error.code === 142) {
        const failedSaveObj = [];
        const savedObjects = [];
        toClone.forEach(cloneObj => {
          cloneObj.dirty() ? failedSaveObj.push(cloneObj) : savedObjects.push(cloneObj);
        });
        if (savedObjects.length) {
          this.setState({
            data: [...savedObjects, ...this.state.data],
            counts: {
              ...this.state.counts,
              [className]: this.getChangedCount(className, savedObjects.length),
            },
          });
        }
        this.addEditCloneRows(failedSaveObj);
      }
      this.setState({
        showCloneSelectedRowsDialog: false,
      });
      this.showNote(error.message, true);
    }
  }

  async showExportSelectedRowsDialog(rows) {
    const { relation, filters } = this.state;
    let exportCount;
    if (rows['*'] && relation && filters.size > 0) {
      // The count of a filtered relation is the number of matching objects, but all of its objects are exported
      const request = this.lastRelationRequest;
      exportCount = await this.fetchRelationCount(relation).catch(() => null);
      if (request !== this.lastRelationRequest) {
        return;
      }
    }
    this.setState({
      rowsToExport: rows,
      exportCount,
    });
  }

  showExportSchemaDialog() {
    this.setState({
      showExportSchemaDialog: true,
    });
  }

  showImportDialog() {
    this.setState({ showImportDialog: true });
  }

  cancelImportDialog() {
    this.setState({ showImportDialog: false });
    this.refresh();
  }

  async confirmImport(importOptions) {
    const className = this.props.params.className;
    const classColumns = this.getClassColumns(className, false);
    const schema = {};
    classColumns.forEach(column => {
      schema[column.name] = column;
    });
    const knownColumns = classColumns.map(c => c.name);

    // Parse the file
    let parseResult;
    if (importOptions.fileType === '.json') {
      parseResult = parseImportJSON(importOptions.content);
    } else {
      parseResult = parseImportCSV(importOptions.content, schema);
    }

    if (parseResult.error) {
      this.showNote(parseResult.error, true);
      if (this.importDialogRef) {
        this.importDialogRef.resetForm();
      }
      return;
    }

    // Check for unknown columns if fail mode
    if (importOptions.unknownColumns === 'fail') {
      const unknownCols = [];
      for (const row of parseResult.rows) {
        for (const key of Object.keys(row)) {
          if (!knownColumns.includes(key) && !unknownCols.includes(key)) {
            unknownCols.push(key);
          }
        }
      }
      if (unknownCols.length > 0) {
        this.showNote(`Unknown columns found: ${unknownCols.join(', ')}. Import aborted.`, true);
        if (this.importDialogRef) {
          this.importDialogRef.resetForm();
        }
        return;
      }
    }

    try {
      // Track rows before duplicate filtering for skip count
      const totalRowsBefore = parseResult.rows.length;

      // Check for duplicates if needed
      if (importOptions.preserveObjectIds && importOptions.duplicateHandling !== 'overwrite') {
        const objectIds = parseResult.rows
          .map(r => r.objectId)
          .filter(Boolean);

        if (objectIds.length > 0) {
          const existing = await checkDuplicates(objectIds, className);

          if (importOptions.duplicateHandling === 'fail' && existing.length > 0) {
            this.showNote(
              `Duplicate objectIds found: ${existing.slice(0, 5).join(', ')}${existing.length > 5 ? '...' : ''}. Import aborted.`,
              true
            );
            if (this.importDialogRef) {
              this.importDialogRef.resetForm();
            }
            return;
          }

          if (importOptions.duplicateHandling === 'skip') {
            const existingSet = new Set(existing);
            parseResult.rows = parseResult.rows.filter(r => !existingSet.has(r.objectId));
            if (parseResult.rows.length === 0) {
              this.showNote('All rows already exist. Nothing to import.', true);
              if (this.importDialogRef) {
                this.importDialogRef.resetForm();
              }
              return;
            }
          }
        }
      }

      const skippedCount = totalRowsBefore - parseResult.rows.length;

      // Build batch requests
      const requests = buildBatchRequests(parseResult.rows, className, {
        preserveObjectIds: importOptions.preserveObjectIds,
        preserveTimestamps: importOptions.preserveTimestamps,
        duplicateHandling: importOptions.duplicateHandling,
        unknownColumns: importOptions.unknownColumns,
        knownColumns,
      });

      // Set dialog to importing state
      if (this.importDialogRef) {
        this.importDialogRef.setImporting();
      }

      // Send batch import
      const results = await sendBatchImport(requests, {
        serverURL: this.context.serverURL,
        applicationId: this.context.applicationId,
        masterKey: this.context.masterKey,
        maintenanceKey: importOptions.preserveTimestamps ? this.context.maintenanceKey : undefined,
        continueOnError: importOptions.continueOnError,
        onProgress: (progress) => {
          if (this.importDialogRef) {
            this.importDialogRef.setProgress(progress);
          }
        },
      });

      // Show results in dialog with skip count included
      if (this.importDialogRef) {
        this.importDialogRef.setResults({
          ...results,
          skipped: results.skipped + skippedCount,
        });
      }
    } catch (error) {
      const msg = typeof error === 'string' ? error : error.message;
      this.showNote(msg || 'Import failed due to a network error.', true);
      if (this.importDialogRef) {
        this.importDialogRef.setResults({
          imported: 0,
          skipped: 0,
          failed: 0,
          errors: [],
          stopped: true,
        });
      }
    }
  }

  cancelExportSelectedRows() {
    this.setState({
      rowsToExport: null,
    });
  }

  async confirmExportSelectedRows(rows, type, indentation) {
    this.setState({ rowsToExport: null, exporting: true, exportingCount: 0 });
    const className = this.getListedClassName();
    // All rows of a relation are its objects
    const query =
      rows['*'] && this.state.relation ? this.state.relation.query() : new Parse.Query(className);

    if (!rows['*']) {
      // Export selected
      const objectIds = [];
      for (const objectId in this.state.rowsToExport) {
        objectIds.push(objectId);
      }
      query.containedIn('objectId', objectIds);
      query.limit(objectIds.length);
    }

    const classColumns = this.getClassColumns(className, false);
    // create object with classColumns as property keys needed for ColumnPreferences.getOrder function
    const columnsObject = {};
    classColumns.forEach(column => {
      columnsObject[column.name] = column;
    });
    // get ordered list of class columns
    const columns = ColumnPreferences.getOrder(
      columnsObject,
      this.context.applicationId,
      className
    ).filter(column => column.visible);

    // The text of an object in the file
    const formatObject = object => {
      if (type === '.json') {
        const json = object._toFullJSON();
        delete json.__type;
        // Indented as an object in the indented list of objects
        return indentation
          ? `  ${JSON.stringify(json, null, 2).replace(/\n/g, '\n  ')}`
          : JSON.stringify(json);
      }
      return columns
        .map(column => {
          const type = columnsObject[column.name].type;
          if (column.name === 'objectId') {
            return object.id;
          } else if (type === 'Relation' || type === 'Pointer') {
            if (object.get(column.name)) {
              return object.get(column.name).id;
            } else {
              return '';
            }
          } else {
            let colValue;
            if (column.name === 'ACL') {
              colValue = object.getACL();
            } else {
              colValue = object.get(column.name);
            }
            // Stringify objects and arrays
            if (
              Object.prototype.toString.call(colValue) === '[object Object]' ||
              Object.prototype.toString.call(colValue) === '[object Array]'
            ) {
              colValue = JSON.stringify(colValue);
            }
            if (typeof colValue === 'string') {
              if (colValue.includes('"')) {
                // Has quote in data, escape and quote
                // If the value contains both a quote and delimiter, adding quotes and escaping will take care of both scenarios
                colValue = colValue.split('"').join('""');
                return `"${colValue}"`;
              } else if (colValue.includes(',')) {
                // Has delimiter in data, surround with quote (which the value doesn't already contain)
                return `"${colValue}"`;
              } else {
                // No quote or delimiter, just include plainly
                return `${colValue}`;
              }
            } else if (colValue === undefined) {
              // Export as empty CSV field
              return '';
            } else {
              return `${colValue}`;
            }
          }
        })
        .join(',');
    };

    // The texts before, between and after the objects of a file
    let [start, separator, end] = ['[', ',', ']'];
    if (type !== '.json') {
      [start, separator, end] = [`${columns.map(column => column.name).join(',')}\n`, '\n', '\n'];
    } else if (indentation) {
      [start, separator, end] = ['[\n', ',\n', '\n]'];
    }

    // Downloads a file of the texts of objects, which stay separate parts because browsers limit the length of a text
    const writeFile = texts => {
      let parts = [type === '.json' ? '[]' : start];
      if (texts.length > 0) {
        parts = [start];
        texts.forEach((text, index) => {
          if (index > 0) {
            parts.push(separator);
          }
          parts.push(text);
        });
        parts.push(end);
      }
      const element = document.createElement('a');
      const file = new Blob(parts, { type: type === '.json' ? 'application/json' : 'text/csv' });
      element.href = URL.createObjectURL(file);
      element.download = `${className}${type === '.json' ? '.json' : '.csv'}`;
      document.body.appendChild(element); // Required for this to work in FireFox
      element.click();
      document.body.removeChild(element);
    };

    try {
      if (!rows['*']) {
        writeFile((await query.find({ useMasterKey: true })).map(formatObject));
      } else {
        // Large exports are split into files of up to 1 GB
        const maxFileSize = 2 ** 30;
        const encoder = new TextEncoder();
        const emptyFileSize = encoder.encode(start + end).length;
        let texts = [];
        let fileSize = emptyFileSize;
        let exportedCount = 0;
        await query.eachBatch(
          objects => {
            for (const object of objects) {
              const text = formatObject(object);
              const size = encoder.encode(text).length;
              if (texts.length > 0 && fileSize + separator.length + size > maxFileSize) {
                writeFile(texts);
                texts = [];
                fileSize = emptyFileSize;
              }
              // A separator is written only between objects
              fileSize += (texts.length > 0 ? separator.length : 0) + size;
              texts.push(text);
            }
            exportedCount += objects.length;
            this.setState({ exportingCount: exportedCount });
          },
          { useMasterKey: true }
        );
        // The last objects, or only the column names if there are none
        writeFile(texts);
      }
    } catch (error) {
      this.showNote(error.message, true);
    }
    this.setState({ exporting: false, exportingCount: 0 });
  }

  getClassRelationColumns(className) {
    const currentClassName = this.props.params.className;
    return this.getClassColumns(className, false)
      .map(column => {
        if (column.type === 'Relation' && column.targetClass === currentClassName) {
          return column.name;
        }
      })
      .filter(column => column);
  }

  getClassColumns(className, onlyTouchable = true) {
    let columns = [];
    const classes = this.props.schema.data.get('classes');
    classes.get(className).forEach((field, name) => {
      columns.push({
        ...field,
        name,
      });
    });
    if (onlyTouchable) {
      let untouchable = DefaultColumns.All;
      if (className[0] === '_' && DefaultColumns[className]) {
        untouchable = untouchable.concat(DefaultColumns[className]);
      }
      columns = columns.filter(column => untouchable.indexOf(column.name) === -1);
    }
    return columns;
  }

  renderSidebar() {
    const current = this.props.params.className || '';
    const classes = this.props.schema.data.get('classes');
    if (!classes) {
      return null;
    }
    const special = [];
    const categories = [];
    classes.forEach((value, key) => {
      let count = this.state.counts[key];
      if (count === undefined) {
        count = this.getUnknownCount(key);
      } else if (count >= 1000) {
        count = prettyNumber(count);
      }
      if (SpecialClasses.includes(key)) {
        special.push({ name: key, id: key, count: count });
      } else {
        categories.push({ name: key, count: count });
      }
    });
    special.sort((a, b) => stringCompare(a.name, b.name));
    categories.sort((a, b) => stringCompare(a.name, b.name));
    if (special.length > 0 && categories.length > 0) {
      special.push({ type: 'separator', id: 'classSeparator' });
    }
    const allCategories = [];
    for (const row of [...special, ...categories]) {
      let filters = this.state.classFilters[row.name];

      // Fallback to local storage ONLY if not using server storage and filters not loaded yet
      if (filters === undefined &&
          (!this.filterPreferencesManager?.isServerConfigEnabled() ||
           !prefersServerStorage(this.context.applicationId))) {
        const prefs = ClassPreferences.getPreferences(this.context.applicationId, row.name);
        filters = prefs?.filters || [];
      } else if (filters === undefined) {
        filters = [];
      }

      // Set filters sorted alphabetically and create a new row object to trigger re-render
      const sortedFilters = filters.sort((a, b) => a.name.localeCompare(b.name));
      allCategories.push({
        ...row,
        filters: sortedFilters
      });
    }

    return (
      <CategoryList
        current={current}
        params={this.props.location?.search}
        linkPrefix={'browser/'}
        filterClicked={url => {
          this.resetPage();
          this.props.navigate(generatePath(this.context, url));
        }}
        classClicked={() => {
          this.resetPage();
        }}
        onEditFilter={this.editFilter}
        categories={allCategories}
      />
    );
  }

  /**
   * Resets the page to the first page of results and scrolls to the top.
   */
  resetPage() {
    // Unselect any currently selected cell and cancel editing action
    this.dataBrowserRef.current.setCurrent(null);
    this.dataBrowserRef.current.setEditing(false);

    // Scroll to top
    window.scrollTo({
      top: 0,
      behavior: 'smooth',
    });

    // Reset pagination to page 1
    this.setState({
      skip: 0,
    });
  }

  showNote(message, isError) {
    if (!message) {
      return;
    }

    clearTimeout(this.noteTimeout);

    if (isError) {
      this.setState({ lastError: message, lastNote: null });
    } else {
      this.setState({ lastNote: message, lastError: null });
    }

    this.noteTimeout = setTimeout(() => {
      this.setState({ lastError: null, lastNote: null });
    }, 3500);
  }

  async fetchArrayConfigParams(app = this.context) {
    try {
      const configStore = getStore('Config');
      await configStore.dispatch(ConfigActionTypes.FETCH, {}, app);
      // Check if component is still mounted before updating state
      if (!this._isMounted) {
        return;
      }
      const configData = configStore.getData(this.context);
      if (configData) {
        const params = configData.get('params');
        const masterKeyOnly = configData.get('masterKeyOnly');
        const arrayParams = [];
        if (params) {
          params.forEach((value, key) => {
            if (Array.isArray(value)) {
              arrayParams.push({
                name: key,
                value: value,
                masterKeyOnly: masterKeyOnly?.get(key) || false,
              });
            }
          });
        }
        // Sort alphabetically by name
        arrayParams.sort((a, b) => a.name.localeCompare(b.name));
        this.setState({ arrayConfigParams: arrayParams });
      }
    } catch (error) {
      console.error('Failed to fetch config params:', error);
    }
  }

  getEntryType(value) {
    if (Array.isArray(value)) {
      return 'array';
    }
    if (value === null) {
      return 'null';
    }
    return typeof value;
  }

  handleAddToArrayConfig(param, selectedText) {
    const { arrayConfigParams } = this.state;
    const paramData = arrayConfigParams.find(p => p.name === param);
    let lastType = null;
    if (paramData && paramData.value.length > 0) {
      lastType = this.getEntryType(paramData.value[paramData.value.length - 1]);
    }

    // If the last item in the array is a string, wrap the prefilled text in quotes
    let prefillValue = selectedText;
    if (lastType === 'string') {
      prefillValue = `"${selectedText}"`;
    }

    this.setState({
      showAddToConfigDialog: true,
      addToConfigParam: param,
      addToConfigLastType: lastType,
      addToConfigPrefillValue: prefillValue,
    });
  }

  async handleConfirmAddToConfig(value) {
    // Another app can be opened while the config is fetched
    const app = this.context;
    try {
      const param = this.state.addToConfigParam;
      // The server resets the setting if it is not sent along, so send the latest one
      const config = await getStore('Config').dispatch(ConfigActionTypes.FETCH, {}, app);
      const masterKeyOnly = config.get('masterKeyOnly')?.get(param) || false;

      await app.apiRequest(
        'PUT',
        'config',
        {
          params: {
            [param]: { __op: 'AddUnique', objects: [Parse._encode(value)] },
          },
          masterKeyOnly: { [param]: masterKeyOnly },
        },
        { useMasterKey: true }
      );

      this.showNote(`Entry added to ${param}`, false);
      // Refresh config params
      await this.fetchArrayConfigParams();
    } catch (error) {
      this.showNote(`Failed to add entry: ${error.message}`, true);
    } finally {
      this.setState({
        showAddToConfigDialog: false,
        addToConfigParam: '',
        addToConfigLastType: null,
        addToConfigPrefillValue: '',
      });
    }
  }

  showEditRowDialog(selectRow, objectId) {
    // objectId is optional param which is used for doubleClick event on objectId BrowserCell
    if (selectRow) {
      // remove all selected rows and select doubleClicked row
      this.setState({ selection: {} });
      this.selectRow(objectId, true);
    }
    this.setState({
      showEditRowDialog: true,
    });
  }

  showPointerKeyDialog() {
    this.setState({ showPointerKeyDialog: true });
  }

  closeEditRowDialog() {
    this.setState({
      showEditRowDialog: false,
    });
  }

  handleShowAcl(row, col) {
    this.dataBrowserRef.current.setCurrent({ row, col });
    this.dataBrowserRef.current.setEditing(true);
  }

  // skips key controls handling when dialog is opened
  onDialogToggle(opened) {
    this.setState({ showPermissionsDialog: opened });
  }

  async onChangeDefaultKey(name) {
    ColumnPreferences.setPointerDefaultKey(
      this.context.applicationId,
      this.props.params.className,
      name
    );
    this.setState({ showPointerKeyDialog: false });
  }

  onMouseDownRowCheckBox(checked) {
    this.setState({
      rowCheckboxDragging: true,
      draggedRowSelection: !checked,
    });
  }

  onMouseUpRowCheckBox() {
    this.state.rowCheckboxDragging &&
      this.setState({
        rowCheckboxDragging: false,
        draggedRowSelection: false,
      });
  }

  onMouseOverRowCheckBox(id) {
    if (this.state.rowCheckboxDragging) {
      this.selectRow(id, this.state.draggedRowSelection);
    }
  }

  renderContent() {
    let browser = null;
    let className = this.props.params.className;
    if (this.state.relation) {
      className = this.state.relation.targetClassName;
    }
    const classes = this.props.schema.data.get('classes');
    if (classes) {
      if (classes.size === 0) {
        browser = (
          <div className={styles.empty}>
            <EmptyState
              title="You have no classes yet"
              description={'This is where you can view and edit your app\u2019s data'}
              icon="files-solid"
              cta="Create your first class"
              action={this.showCreateClass}
            />
          </div>
        );
      } else if (className && classes.get(className)) {
        let columns = {
          objectId: { type: 'String' },
        };
        if (this.state.isUnique) {
          columns = {};
        }
        classes.get(className).forEach(({ type, targetClass, required }, name) => {
          if (name === 'objectId' || (this.state.isUnique && name !== this.state.uniqueField)) {
            return;
          }
          const info = { type, required: !!required };
          if (
            className === '_User' &&
            (name === 'username' || name === 'password' || name === 'authData')
          ) {
            info.required = true;
          }
          if (className === '_Role' && (name === 'name' || name === 'ACL')) {
            info.required = true;
          }
          if (targetClass) {
            info.targetClass = targetClass;
          }
          columns[name] = info;
        });

        let count;
        if (this.state.relation) {
          count = this.state.relationCount;
        } else {
          if (className in this.state.filteredCounts) {
            count = this.state.filteredCounts[className];
          } else {
            count = this.state.counts[className];
          }
        }
        browser = (
          <>
            <DataBrowser
              app={this.context}
              ref={this.dataBrowserRef}
              isUnique={this.state.isUnique}
              uniqueField={this.state.uniqueField}
              count={count}
              perms={this.state.clp[className]}
              schema={this.props.schema}
              filters={this.state.filters}
              savedFilters={this.state.classFilters[className] || EMPTY_FILTERS_ARRAY}
              onFilterChange={this.updateFilters}
              onFilterSave={(...args) => this.saveFilters(...args)}
              onDeleteFilter={this.deleteFilter}
              onRemoveColumn={this.showRemoveColumn}
              onDeleteRows={this.showDeleteRows}
              onDropClass={this.showDropClass}
              onExport={this.showExport}
              onChangeCLP={this.handleCLPChange}
              onRefresh={this.refresh}
              onRefreshObjects={this.refreshObjects}
              reloadDataTableAfterScript={this.state.reloadDataTableAfterScript}
              toggleReloadDataTableAfterScript={this.toggleReloadDataTableAfterScript}
              onScriptModalResponse={this.handleScriptModalResponse}
              onAttachRows={this.showAttachRowsDialog}
              onAttachSelectedRows={this.showAttachSelectedRowsDialog}
              onExecuteScriptRows={this.showExecuteScriptRowsDialog}
              onCloneSelectedRows={this.showCloneSelectedRowsDialog}
              onEditSelectedRow={this.showEditRowDialog}
              onEditPermissions={this.onDialogToggle}
              onExportSelectedRows={this.showExportSelectedRowsDialog}
              onExportSchema={this.showExportSchemaDialog}
              onImport={this.showImportDialog}
              onSaveNewRow={this.saveNewRow}
              onShowPointerKey={this.showPointerKeyDialog}
              onAbortAddRow={this.abortAddRow}
              onSaveEditCloneRow={this.saveEditCloneRow}
              onAbortEditCloneRow={this.abortEditCloneRow}
              onCancelPendingEditRows={this.cancelPendingEditRows}
              currentUser={this.state.currentUser}
              useMasterKey={this.state.useMasterKey}
              login={this.login}
              logout={this.logout}
              toggleMasterKeyUsage={this.toggleMasterKeyUsage}
              markRequiredFieldRow={this.state.markRequiredFieldRow}
              requiredColumnFields={this.state.requiredColumnFields}
              columns={columns}
              className={className}
              fetchNextPage={this.fetchNextPage}
              maxFetched={this.state.lastMax}
              selectRow={this.selectRow}
              selection={this.state.selection}
              data={this.state.data}
              ordering={this.state.ordering}
              newObject={this.state.newObject}
              editCloneRows={this.state.editCloneRows}
              relation={this.state.relation}
              disableKeyControls={this.hasExtras()}
              updateRow={this.updateRow}
              updateOrdering={this.updateOrdering}
              onPointerClick={this.handlePointerClick}
              onPointerCmdClick={this.handlePointerCmdClick}
              setRelation={this.setRelation}
              onAddColumn={this.showAddColumn}
              onAddRow={this.addRow}
              onAddRowWithModal={this.addRowWithModal}
              onAddClass={this.showCreateClass}
              showNote={this.showNote}
              onMouseDownRowCheckBox={this.onMouseDownRowCheckBox}
              onMouseUpRowCheckBox={this.onMouseUpRowCheckBox}
              onMouseOverRow={this.onMouseOverRowCheckBox}
              onMouseOverRowCheckBox={this.onMouseOverRowCheckBox}
              classes={this.classes}
              classwiseCloudFunctions={this.state.classwiseCloudFunctions}
              appName={this.props.params.appId}
              limit={this.state.limit}
              skip={this.state.skip}
              onCellSelectionChange={this.handleCellSelectionChange}
              arrayConfigParams={this.state.arrayConfigParams}
              onAddToArrayConfig={this.handleAddToArrayConfig}
            />
            <BrowserFooter
              skip={this.state.skip}
              setSkip={skip => {
                if (skip === this.state.skip) {
                  return; // Going back would lead to the same page
                }
                this.setState({ skip }, () => {
                  this.updateURL(skip, null);
                });
              }}
              count={count}
              rows={this.state.data?.length}
              unknownCount={this.getUnknownCount(className)}
              limit={this.state.limit}
              setLimit={limit => {
                this.setState({ limit, skip: 0 }, () => {
                  this.updateURL(0, limit);
                });
              }}
              hasSelectedRows={Object.keys(this.state.selection).length > 0}
              selectedRowsMessage={SELECTED_ROWS_MESSAGE}
              selectedCellsCount={this.state.selectedCellsCount}
              selectedData={this.state.selectedData}
            />
          </>
        );
      }
    }
    let extras = null;
    if (this.state.showPointerKeyDialog) {
      const currentColumns = this.getClassColumns(className).map(column => column.name);
      extras = (
        <PointerKeyDialog
          app={this.context}
          className={className}
          currentColumns={currentColumns}
          onCancel={() => this.setState({ showPointerKeyDialog: false })}
          onConfirm={this.onChangeDefaultKey}
        />
      );
    } else if (this.state.showCreateClassDialog) {
      extras = (
        <CreateClassDialog
          currentAppSlug={this.context.slug}
          onAddColumn={this.showAddColumn}
          currentClasses={this.props.schema.data.get('classes').keySeq().toArray()}
          onCancel={() => this.setState({ showCreateClassDialog: false })}
          onConfirm={this.createClass}
        />
      );
    } else if (this.state.showAddColumnDialog) {
      const currentApp = this.context || {};
      const currentColumns = [];
      classes.get(className).forEach((field, name) => {
        currentColumns.push(name);
      });
      extras = (
        <AddColumnDialog
          onAddColumn={this.showAddColumn}
          currentColumns={currentColumns}
          classes={this.props.schema.data.get('classes').keySeq().toArray()}
          onCancel={() => this.setState({ showAddColumnDialog: false })}
          onConfirm={this.addColumn}
          onContinue={this.addColumnAndContinue}
          showNote={this.showNote}
          parseServerVersion={currentApp.serverInfo && currentApp.serverInfo.parseServerVersion}
        />
      );
    } else if (this.state.showRemoveColumnDialog) {
      const currentColumns = this.getClassColumns(className).map(column => column.name);
      extras = (
        <RemoveColumnDialog
          currentColumns={currentColumns}
          onCancel={() => this.setState({ showRemoveColumnDialog: false })}
          onConfirm={this.removeColumn}
        />
      );
    } else if (this.state.rowsToDelete) {
      extras = (
        <DeleteRowsDialog
          className={className}
          selection={this.state.rowsToDelete}
          relation={this.state.relation}
          onCancel={() => this.setState({ rowsToDelete: null })}
          onConfirm={() => this.deleteRows(this.state.rowsToDelete)}
        />
      );
    } else if (this.state.showDropClassDialog) {
      extras = (
        <DropClassDialog
          className={className}
          onCancel={() =>
            this.setState({
              showDropClassDialog: false,
              lastError: null,
              lastNote: null,
            })
          }
          onConfirm={() => this.dropClass(className)}
        />
      );
    } else if (this.state.showExportDialog) {
      extras = (
        <ExportDialog
          className={className}
          onCancel={() => this.setState({ showExportDialog: false })}
          onConfirm={() => this.exportClass(className)}
        />
      );
    } else if (this.state.showExportSchemaDialog) {
      extras = (
        <ExportSchemaDialog
          className={className}
          schema={this.props.schema.data.get('classes')}
          onCancel={() => this.setState({ showExportSchemaDialog: false })}
          onConfirm={(...args) => this.exportSchema(...args)}
        />
      );
    } else if (this.state.showAttachRowsDialog) {
      extras = (
        <AttachRowsDialog
          relation={this.state.relation}
          onCancel={this.cancelAttachRows}
          onConfirm={this.confirmAttachRows}
        />
      );
    } else if (this.state.showAttachSelectedRowsDialog) {
      extras = (
        <AttachSelectedRowsDialog
          classes={this.props.schema.data.get('classes').keySeq().toArray()}
          onSelectClass={this.getClassRelationColumns}
          selection={this.state.selection}
          onCancel={this.cancelAttachSelectedRows}
          onConfirm={this.confirmAttachSelectedRows}
        />
      );
    } else if (this.state.scriptResponseModal) {
      extras = (
        <ScriptResponseModal
          form={this.state.scriptResponseModal.form}
          objectIds={this.state.scriptResponseModal.objectIds}
          onCancel={this.cancelScriptResponseModal}
          onConfirm={this.confirmScriptResponseModal}
        />
      );
    } else if (this.state.showExecuteScriptRowsDialog) {
      extras = (
        <ExecuteScriptRowsDialog
          currentClass={className}
          selection={this.state.selection}
          onCancel={this.cancelExecuteScriptRowsDialog}
          onConfirm={this.confirmExecuteScriptRows}
          processedScripts={this.state.processedScripts}
        />
      );
    } else if (this.state.showCloneSelectedRowsDialog) {
      extras = (
        <CloneSelectedRowsDialog
          className={className}
          selection={this.state.selection}
          onCancel={this.cancelCloneSelectedRows}
          onConfirm={this.confirmCloneSelectedRows}
        />
      );
    } else if (this.state.showEditRowDialog) {
      const classColumns = this.getClassColumns(className, false);
      // create object with classColumns as property keys needed for ColumnPreferences.getOrder function
      const columnsObject = {};
      classColumns.forEach(column => {
        columnsObject[column.name] = column;
      });
      // get ordered list of class columns
      const columnPreferences = this.context.columnPreference || {};
      const columns = ColumnPreferences.getOrder(
        columnsObject,
        this.context.applicationId,
        className,
        columnPreferences[className]
      );
      // extend columns with their type and targetClass properties
      columns.forEach(column => {
        const { type, targetClass } = columnsObject[column.name];
        column.type = type;
        column.targetClass = targetClass;
      });

      const { data, selection, newObject } = this.state;
      // at this moment only one row must be selected, so take the first and only one
      const selectedKey = Object.keys(selection)[0];
      // if selectedKey is string "undefined" => new row column 'objectId' was clicked
      let selectedId = selectedKey === 'undefined' ? undefined : selectedKey;
      // if selectedId is undefined and newObject is null it means new row was just saved and added to data array
      const isJustSavedObject = selectedId === undefined && newObject === null;
      // if new object just saved, remove new row selection and select new added row
      if (isJustSavedObject) {
        selectedId = data[0].id;
        this.setState({ selection: {} });
        this.selectRow(selectedId, true);
      }

      const row = data.findIndex(d => d.id === selectedId);

      const attributes = selectedId ? data[row].attributes : newObject.attributes;

      const selectedObject = {
        row: row,
        id: selectedId,
        ...attributes,
      };

      extras = (
        <EditRowDialog
          className={className}
          columns={columns}
          selectedObject={selectedObject}
          handlePointerClick={this.handlePointerClick}
          setRelation={this.setRelation}
          handleShowAcl={this.handleShowAcl}
          onClose={this.closeEditRowDialog}
          onSaveNewRow={this.saveNewRow}
          onAbortAddRow={this.abortAddRow}
          updateRow={this.updateRow}
          confirmAttachSelectedRows={this.confirmAttachSelectedRows}
          schema={this.props.schema}
          useMasterKey={this.state.useMasterKey}
          limit={this.state.limit}
          showNote={this.showNote}
        />
      );
    } else if (this.state.rowsToExport) {
      extras = (
        <ExportSelectedRowsDialog
          className={className}
          selection={this.state.rowsToExport}
          count={
            this.state.relation
              ? this.state.exportCount === undefined
                ? this.state.relationCount
                : this.state.exportCount
              : this.state.counts[className]
          }
          data={this.state.data}
          onCancel={this.cancelExportSelectedRows}
          onConfirm={(type, indentation) =>
            this.confirmExportSelectedRows(this.state.rowsToExport, type, indentation)
          }
        />
      );
    } else if (this.state.showImportDialog) {
      extras = (
        <ImportDataDialog
          ref={(ref) => { this.importDialogRef = ref; }}
          className={className}
          maintenanceKey={this.context.maintenanceKey}
          onCancel={this.cancelImportDialog}
          onConfirm={this.confirmImport}
        />
      );
    } else if (this.state.showAddToConfigDialog) {
      extras = (
        <AddArrayEntryDialog
          onCancel={() =>
            this.setState({
              showAddToConfigDialog: false,
              addToConfigParam: '',
              addToConfigLastType: null,
              addToConfigPrefillValue: '',
            })
          }
          onConfirm={this.handleConfirmAddToConfig}
          lastType={this.state.addToConfigLastType}
          param={this.state.addToConfigParam}
          initialValue={this.state.addToConfigPrefillValue}
        />
      );
    }

    let notification = null;
    const pageTitle = `${this.props.params.className} - Parse Dashboard`;

    if (this.state.lastError) {
      notification = <Notification note={this.state.lastError} isErrorNote={true} />;
    } else if (this.state.lastNote) {
      notification = <Notification note={this.state.lastNote} isErrorNote={false} />;
    } else if (this.state.exporting) {
      notification = (
        <Notification
          note={`Exporting ${this.state.exportingCount}+ objects...`}
          isErrorNote={false}
        />
      );
    }
    const selectionCount = Object.keys(this.state.selection).length;
    return (
      <div>
        <Helmet>
          <title>{pageTitle}</title>
        </Helmet>
        <SelectedRowsNavigationPrompt when={selectionCount > 0 && !this.state.exporting} />
        {browser}
        {notification}
        {extras}
      </div>
    );
  }
}

export default Browser;

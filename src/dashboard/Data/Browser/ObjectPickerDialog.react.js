import React from 'react';
import { List } from 'immutable';
import * as ColumnPreferences from 'lib/ColumnPreferences';
import queryFromFilters from 'lib/queryFromFilters';
import Modal from 'components/Modal/Modal.react';
import Button from 'components/Button/Button.react';
import TextInput from 'components/TextInput/TextInput.react';
import BrowserFooter from 'dashboard/Data/Browser/BrowserFooter.react';
import DataBrowser from 'dashboard/Data/Browser/DataBrowser.react';
import stylesBrowser from 'dashboard/Data/Browser/Browser.scss';
import stylesBrowserFooter from 'dashboard/Data/Browser/BrowserFooter.scss';
import stylesBrowserFilter from 'components/BrowserFilter/BrowserFilter.scss';
import stylesToolbar from 'components/Toolbar/Toolbar.scss';
import stylesColumnsConfiguration from 'components/ColumnsConfiguration/ColumnsConfiguration.scss';
import stylesDataBrowserHeaderBar from 'components/DataBrowserHeaderBar/DataBrowserHeaderBar.scss';
import stylesFooter from 'components/Modal/Modal.scss';
import { CurrentApp } from 'context/currentApp';

export default class ObjectPickerDialog extends React.Component {
  static contextType = CurrentApp;
  constructor(props) {
    super(props);

    const { pointerId } = props;
    this.state = {
      data: null,
      count: 0,
      skip: 0,
      limit: props.limit,
      filters: new List(),
      ordering: '-createdAt',
      selection: pointerId ? { [pointerId]: true } : {},
      // initial relation ids -> currently saved in database
      initialRelationData: [],
      selectionInput: pointerId || '',
      disableDataBrowserKeyControls: false,
    };

    this.idFieldRef = React.createRef();
    // The IDs that the user selected or deselected
    this.changedIds = new Set();
    this.disableDataBrowserKeyControls = this.disableDataBrowserKeyControls.bind(this);
    this.updateFilters = this.updateFilters.bind(this);
    this.refresh = this.refresh.bind(this);
    this.selectRow = this.selectRow.bind(this);
    this.updateSelectionFromInput = this.updateSelectionFromInput.bind(this);
    this.updateOrdering = this.updateOrdering.bind(this);
    this.onConfirm = this.onConfirm.bind(this);
  }

  componentWillMount() {
    this.fetchData();
  }

  disableDataBrowserKeyControls() {
    this.setState({ disableDataBrowserKeyControls: true });
  }

  // Changes the state, and loads the objects for it
  load(changes) {
    this.setState(changes, () => this.fetchData());
  }

  async fetchData() {
    const request = {};
    this.lastRequest = request;
    let result, error;
    try {
      const [data, count] = await Promise.all([this.fetchParseData(), this.fetchParseDataCount()]);
      result = { data, count };
    } catch (e) {
      error = e;
    }
    // Ignore the response if other objects were requested in the meantime
    if (this.lastRequest !== request) {
      return;
    }
    if (error) {
      this.setState({ data: [] });
      this.showError(error);
      return;
    }
    if (this.props.relation) {
      // Select the objects before they are listed, so that their checkboxes are right from the start
      await this.selectRelationRows(result.data).catch(e => this.showError(e));
      if (this.lastRequest !== request) {
        return;
      }
    }
    this.setState(result);
  }

  showError(error) {
    this.props.showNote(typeof error === 'string' ? error : error.message, true);
  }

  async fetchParseData() {
    const { className, useMasterKey } = this.props;
    const { filters, ordering, skip, limit } = this.state;
    const query = await queryFromFilters(className, filters);
    if (ordering[0] === '-') {
      query.descending(ordering.substr(1));
    } else {
      query.ascending(ordering);
    }
    return query.skip(skip).limit(limit).find({ useMasterKey });
  }

  async fetchParseDataCount() {
    const { className, useMasterKey } = this.props;
    const query = await queryFromFilters(className, this.state.filters);
    return query.count({ useMasterKey });
  }

  // Selects the objects that are in the relation. A large relation is not loaded completely, so this
  // looks up the listed objects.
  async selectRelationRows(listedObjects) {
    const { relation, useMasterKey, limit } = this.props;
    if (this.relationSize === undefined) {
      const query = relation.query().descending('createdAt').limit(limit);
      const objects = await query.find({ useMasterKey });
      this.relationSize = objects.length < limit ? objects.length : Infinity;
      this.addRelationData(objects);
    }
    if (this.relationSize === Infinity) {
      const ids = listedObjects.map(({ id }) => id);
      const query = relation.query().containedIn('objectId', ids).limit(ids.length);
      this.addRelationData(await query.find({ useMasterKey }));
    }
  }

  addRelationData(objects) {
    this.setState(({ initialRelationData, selection, selectionInput }) => {
      const added = objects.filter(({ id }) => !initialRelationData.some(object => object.id === id));
      const newIds = added.map(({ id }) => id).filter(id => !this.changedIds.has(id));
      return {
        initialRelationData: [...initialRelationData, ...added],
        selection: { ...selection, ...Object.fromEntries(newIds.map(id => [id, true])) },
        // Keep the text at the end, because the user can be entering an ID
        selectionInput: [...newIds, selectionInput].filter(Boolean).join(', '),
      };
    });
  }

  updateFilters(filters) {
    this.load({ filters, skip: 0 });
  }

  updateOrdering(ordering) {
    this.load({ ordering });
    ColumnPreferences.getColumnSort(ordering, this.context.applicationId, this.props.className);
  }

  refresh() {
    this.load({ data: null });
  }

  selectRow(id, checked) {
    this.changedIds.add(id);
    const { column } = this.props;
    this.setState(({ selection, selectionInput }) => {
      if (checked) {
        if (column.type === 'Pointer') {
          selection = {};
        }
        selection[id] = true;
      } else {
        delete selection[id];
      }
      selectionInput = Object.keys(selection).join(', ');
      return { selection, selectionInput };
    });
  }

  updateSelectionFromInput(newValue) {
    // The length of an ID depends on the server
    let ids = newValue.split(',').map(id => id.trim()).filter(Boolean);
    if (this.props.column.type === 'Pointer') {
      ids = ids.slice(0, 1);
    }
    [...Object.keys(this.state.selection), ...ids]
      .filter(id => !this.state.selection[id] || !ids.includes(id))
      .forEach(id => this.changedIds.add(id));
    this.setState({
      selection: Object.fromEntries(ids.map(id => [id, true])),
      selectionInput: ids.join(', '),
      disableDataBrowserKeyControls: false,
    });
  }

  onConfirm() {
    const { onConfirm, column } = this.props;
    const isRelation = column.type === 'Relation';
    const { selection, initialRelationData } = this.state;
    const currentSelection = Object.keys(selection);
    const newValue = isRelation
      ? currentSelection.filter(id => !initialRelationData.some(object => object.id === id))
      : currentSelection;
    const toDelete = isRelation
      ? initialRelationData.filter(({ id }) => !currentSelection.includes(id))
      : undefined;
    onConfirm(newValue, toDelete);
  }

  render() {
    const { schema, column, className, onCancel } = this.props;
    const {
      data,
      count,
      skip,
      limit,
      filters,
      ordering,
      selection,
      selectionInput,
      disableDataBrowserKeyControls,
    } = this.state;

    const columns = { objectId: { type: 'String' } };
    const classes = schema.data.get('classes');
    classes.get(className).forEach(({ type, targetClass }, name) => {
      if (name === 'objectId') {
        return;
      }
      const info = { type };
      if (targetClass) {
        info.targetClass = targetClass;
      }
      columns[name] = info;
    });

    return (
      <Modal
        open
        type={Modal.Types.VALID}
        icon="edit-solid"
        iconSize={30}
        title={`Select ${column.name}`}
        subtitle={`${column.type} <${column.targetClass}>`}
        width={'80vw'}
        initialFocusRef={column.type === 'Pointer' ? this.idFieldRef : undefined}
        customFooter={
          <div style={{ textAlign: 'right' }} className={stylesFooter.footer}>
            <div className={stylesBrowser.selectionInputWrapper}>
              <TextInput
                ref={this.idFieldRef}
                monospace={true}
                height="30px"
                placeholder={
                  column.type === 'Relation' ? 'ox0QZFl7eg, qs81Q72lTL, etc...' : 'ox0QZFl7eg'
                }
                value={selectionInput}
                onChange={newValue =>
                  this.setState({
                    selectionInput: newValue,
                    disableDataBrowserKeyControls: true,
                  })
                }
                onFocus={this.disableDataBrowserKeyControls}
                onBlur={newValue => this.updateSelectionFromInput(newValue)}
              />
            </div>
            <Button value="Cancel" onClick={onCancel} />
            <Button
              primary={true}
              value={`Save ${column.type}`}
              color="green"
              onClick={this.onConfirm}
            />
          </div>
        }
      >
        <div
          className={[
            stylesBrowser.objectPickerContent,
            stylesBrowserFilter.objectPickerContent,
            stylesToolbar.objectPickerContent,
            stylesColumnsConfiguration.objectPickerContent,
            column.type === 'Pointer' ? stylesDataBrowserHeaderBar.pickerPointer : '',
          ].join(' ')}
        >
          <div className={stylesBrowser.selectionSection}>
            <div className={stylesBrowser.selectionHeader}>
              <p>selected</p>
            </div>
            <div className={stylesBrowser.selectionList}>
              {Object.keys(selection).map(id => {
                return (
                  <Button
                    key={id}
                    value={id}
                    color="red"
                    width="108px"
                    additionalStyles={{
                      height: '22px',
                      lineHeight: '22px',
                      padding: '0',
                      fontSize: '12px',
                      marginBottom: '9px',
                      fontFamily: 'Source Code Pro, Courier New, monospace',
                    }}
                    onClick={() => this.selectRow(id, false)}
                  />
                );
              })}
            </div>
          </div>
          <DataBrowser
            app={this.context}
            count={count}
            schema={schema}
            filters={filters}
            onFilterChange={this.updateFilters}
            onRefresh={this.refresh}
            columns={columns}
            className={className}
            skip={skip}
            limit={limit}
            selectRow={this.selectRow}
            selection={selection}
            data={data}
            ordering={ordering}
            disableKeyControls={disableDataBrowserKeyControls}
            disableSecurityDialog={true}
            updateOrdering={this.updateOrdering}
          />
        </div>
        <div className={stylesBrowserFooter.objectPickerFooter}>
          <BrowserFooter
            skip={skip}
            setSkip={newSkip => newSkip !== skip && this.load({ skip: newSkip, data: null })}
            count={count}
            limit={limit}
            setLimit={newLimit => this.load({ limit: newLimit, skip: 0, data: null })}
          />
        </div>
      </Modal>
    );
  }
}

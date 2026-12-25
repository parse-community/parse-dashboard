/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import * as Filters from 'lib/Filters';
import * as PushUtils from 'lib/PushUtils';
import * as PushConstants from 'dashboard/Push/PushConstants';
import Button from 'components/Button/Button.react';
import Field from 'components/Field/Field.react';
import Filter from 'components/Filter/Filter.react';
import FormNote from 'components/FormNote/FormNote.react';
import InstallationCondition from 'components/PushAudienceDialog/InstallationCondition.react';
import Label from 'components/Label/Label.react';
import Modal from 'components/Modal/Modal.react';
import MultiSelect from 'components/MultiSelect/MultiSelect.react';
import MultiSelectOption from 'components/MultiSelect/MultiSelectOption.react';
import PropTypes from 'lib/PropTypes';
import queryFromFilters from 'lib/queryFromFilters';
import React from 'react';
import styles from 'components/PushAudienceDialog/PushAudienceDialog.scss';
import TextInput from 'components/TextInput/TextInput.react';
import Toggle from 'components/Toggle/Toggle.react';
import { List, Map } from 'immutable';
import { CurrentApp } from 'context/currentApp';

const PARSE_SERVER_SUPPORTS_SAVED_AUDIENCES = true;
const AUDIENCE_SIZE_FETCHING_ENABLED = true;
// The class of the devices that an audience selects
const INSTALLATION_CLASS = '_Installation';
// The constraints that the data browser does not offer, and `unique`, which only the data browser supports
const BLACKLISTED_CONSTRAINTS = Filters.BLACKLISTED_FILTERS.concat('unique');

const filterFormatter = (filters, schema) => {
  return filters.map(filter => {
    let type = schema[filter.get('field')];
    if (
      Object.prototype.hasOwnProperty.call(Filters.Constraints[filter.get('constraint')], 'field')
    ) {
      type = Filters.Constraints[filter.get('constraint')].field;
    }
    // Format any stringified fields
    if (type === 'Number') {
      return filter.set('compareTo', parseFloat(filter.get('compareTo')));
    }
    return filter;
  });
};

const isJsonObject = text => {
  try {
    const value = JSON.parse(text);
    return typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length > 0;
  } catch {
    return false;
  }
};

// Whether a condition has the value that its constraint needs
const isComplete = (filter, schema) => {
  const name = filter.get('constraint');
  const compareTo = filter.get('compareTo');
  const constraint = Filters.Constraints[name];
  if (!constraint.comparable) {
    return true;
  }
  if (name === 'containedIn') {
    const field = schema[filter.get('field')];
    return (
      Array.isArray(compareTo) &&
      compareTo.length > 0 &&
      compareTo.every(item => Filters.canListHaveItem(field, item))
    );
  }
  switch (constraint.field || schema[filter.get('field')].type) {
    case 'Object':
      return isJsonObject(compareTo);
    case 'Number':
      return typeof compareTo === 'number' && !isNaN(compareTo);
    case 'Pointer':
      return Boolean(compareTo?.objectId);
    default:
      return compareTo !== undefined && compareTo !== null && compareTo !== '';
  }
};

export default class PushAudienceDialog extends React.Component {
  static contextType = CurrentApp;
  constructor() {
    super();
    this.xhrHandle = null;
    this.state = {
      platforms: [],
      filters: new List(),
      saveForFuture: false,
      disabled: true,
      audienceName: '',
      audienceSize: undefined,
      approximate: false,
      errorMessage: undefined,
    };
  }

  componentWillMount() {
    const stateSettings = {};
    const audienceInfo = this.props.audienceInfo;
    //this case is only for 'New Segment' to prepopulate existing audience
    if (audienceInfo) {
      if (audienceInfo.query) {
        const { deviceType } = audienceInfo.query;
        stateSettings.platforms = deviceType.$in || [];
      }
      if (audienceInfo.filters) {
        stateSettings.filters = audienceInfo.filters;
      }
      if (audienceInfo.name) {
        stateSettings.audienceName = audienceInfo.name;
      }
      this.setState(stateSettings, this.fetchAudienceSize.bind(this));
    }
  }

  componentWillUnmount() {
    if (this.xhrHandle) {
      this.xhrHandle.abort();
    }
  }

  handleChange(newValue) {
    this.setState({ platforms: newValue }, this.fetchAudienceSize.bind(this));
  }

  handleAddCondition() {
    if (!this.props.schema || !Object.keys(this.props.schema).length) {
      this.setState({
        errorMessage:
          'You first need to create the Installation class before adding conditions to an audience.',
      });
      return;
    }
    const available = Filters.availableFilters(this.getFields(), this.state.filters);
    const field = Object.keys(available)[0];
    // Every field has a condition already
    if (!field) {
      return;
    }
    this.setState(
      ({ filters }) => ({
        filters: filters.push(
          new Map({ class: INSTALLATION_CLASS, field, constraint: available[field][0] })
        ),
      }),
      this.fetchAudienceSize.bind(this)
    );
  }

  handleAudienceName(name) {
    //TODO: add some client side regex validation for immediate feedback
    this.setState({ audienceName: name });
  }

  handleSaveForFuture(value) {
    this.setState({ saveForFuture: value });
  }

  async fetchAudienceSize() {
    if (!this.context) {
      //so we don't break the PIG demo
      return;
    }
    // Only the size for the current conditions is shown
    const request = (this.sizeRequest = {});
    if (!this.hasCompleteConditions()) {
      return;
    }
    this.setState({ audienceSize: undefined });

    // The size is null if the devices can't be counted
    let size = { approximate: false, count: null };
    try {
      let query = {};
      const parseQuery = await queryFromFilters(INSTALLATION_CLASS, this.state.filters);
      if (this.sizeRequest !== request) {
        return;
      }

      if (parseQuery && parseQuery.toJSON()) {
        query = parseQuery.toJSON().where || {};
      }
      query.deviceType = { $in: this.state.platforms };
      const { xhr, promise } = this.context.fetchPushSubscriberCount(
        PushConstants.NEW_SEGMENT_ID,
        query
      );
      if (this.xhrHandle) {
        //cancel existing xhr - prevent from stacking
        this.xhrHandle.abort();
      }
      this.xhrHandle = xhr;
      size = await promise;
    } catch (error) {
      console.error('Error counting the devices of an audience:', error);
    }
    if (this.sizeRequest === request) {
      this.setState({ approximate: size.approximate, audienceSize: size.count });
    }
  }

  // The fields of a condition, without the device type, which is selected as a platform
  getFields() {
    return Object.fromEntries(
      Object.entries(this.props.schema || {}).filter(([field]) => field !== 'deviceType')
    );
  }

  hasCompleteConditions() {
    return this.state.filters.every(filter => isComplete(filter, this.props.schema));
  }

  valid() {
    if (this.state.platforms.length === 0) {
      //check that at least one platform is chosen
      return false;
    }

    if (
      (this.state.saveForFuture || this.props.disableNewSegment) &&
      this.state.audienceName.length === 0
    ) {
      //check that a name is written
      return false;
    }
    return this.hasCompleteConditions();
  }

  render() {
    const classes = { [INSTALLATION_CLASS]: this.getFields() };
    const options = [];
    const availableDevices = this.props.availableDevices;
    // TODO: handle empty case when 0 devices - should display link to device creation.
    // TODO: handle misconfigured device link
    for (const index in availableDevices) {
      options.push(
        <MultiSelectOption key={`device${index}`} value={availableDevices[index]}>
          {PushConstants.DEVICE_MAP[availableDevices[index]]}
        </MultiSelectOption>
      );
    }
    const platformSelect = (
      <MultiSelect
        endDelineator="or"
        fixed={true}
        value={this.state.platforms}
        onChange={this.handleChange.bind(this)}
        placeHolder="Choose some platforms..."
      >
        {options}
      </MultiSelect>
    );
    const nonEmptyConditions = this.state.filters.size !== 0 ? true : false;
    const audienceSize =
      this.hasCompleteConditions() && this.state.audienceSize !== null
        ? PushUtils.formatCountDetails(this.state.audienceSize, this.state.approximate)
        : '-';
    const customFooter = (
      <div className={styles.footer}>
        {AUDIENCE_SIZE_FETCHING_ENABLED ? (
          <div className={styles.audienceSize}>
            <div className={styles.audienceSizeText}>AUDIENCE SIZE</div>
            <div className={styles.audienceSizeDescription}>{audienceSize}</div>
          </div>
        ) : null}
        <Button
          value="Cancel"
          disabled={this.props.progress}
          onClick={this.props.secondaryAction}
        />
        <Button
          primary={true}
          progress={this.props.progress}
          value={this.props.progress ? 'Creating audience...' : 'Use this audience'}
          color="blue"
          disabled={!this.valid() || this.props.progress}
          onClick={this.props.primaryAction.bind(undefined, {
            platforms: this.state.platforms,
            name: this.state.audienceName,
            filters: this.state.filters,
            formattedFilters: filterFormatter(this.state.filters, this.props.schema),
            saveForFuture: this.state.saveForFuture,
          })}
        />
      </div>
    );

    const futureUseSegment = [];

    if (!this.props.disableNewSegment) {
      if (PARSE_SERVER_SUPPORTS_SAVED_AUDIENCES) {
        futureUseSegment.push(
          <Field
            key={'saveForFuture'}
            label={<Label text="Save this audience for future use?" />}
            input={
              <Toggle
                value={this.state.saveForFuture}
                type={Toggle.Types.YES_NO}
                onChange={this.handleSaveForFuture.bind(this)}
              />
            }
          />
        );
      }

      if (this.state.saveForFuture) {
        futureUseSegment.push(
          <Field
            key={'audienceName'}
            labelWidth={55}
            label={<Label text="Audience name" />}
            input={
              <TextInput
                placeholder="Choose a name..."
                onChange={this.handleAudienceName.bind(this)}
              />
            }
          />
        );
      }
    } else {
      futureUseSegment.push(
        <Field
          key={'audienceName'}
          labelWidth={55}
          label={<Label text="Audience name" />}
          input={
            <TextInput
              placeholder="Choose a name..."
              onChange={this.handleAudienceName.bind(this)}
            />
          }
        />
      );
    }

    return (
      <Modal
        title={this.props.editMode ? 'Edit audience' : 'Create a new audience'}
        type={Modal.Types.INFO}
        icon="plus-outline"
        width={900}
        customFooter={customFooter}
      >
        <Field
          labelWidth={55}
          label={<Label text="Which platforms should be included?" />}
          input={platformSelect}
        />
        <div className={styles.filter}>
          <Filter
            hideHeader
            className={INSTALLATION_CLASS}
            schema={classes}
            allClasses={classes}
            blacklist={BLACKLISTED_CONSTRAINTS}
            filters={this.state.filters}
            onChange={filters => {
              this.setState({ filters }, this.fetchAudienceSize.bind(this));
            }}
            renderRow={props => <InstallationCondition {...props} />}
          />
        </div>
        <div
          className={[
            styles.addConditions,
            nonEmptyConditions ? styles.nonEmptyConditions : '',
          ].join(' ')}
        >
          <Button
            value={nonEmptyConditions ? 'Add another condition' : 'Add a condition'}
            onClick={this.handleAddCondition.bind(this)}
          />
        </div>
        {futureUseSegment}
        <FormNote
          show={Boolean(
            (this.props.errorMessage && this.props.errorMessage.length > 0) ||
              (this.state.errorMessage && this.state.errorMessage.length > 0)
          )}
          color="red"
        >
          {this.props.errorMessage || this.state.errorMessage}
        </FormNote>
      </Modal>
    );
  }
}

PushAudienceDialog.propTypes = {
  editMode: PropTypes.bool.describe('Flag if true to be edit mode of dialog.'),
  primaryAction: PropTypes.func.isRequired.describe(
    'Primary callback triggered when submitting modal.'
  ),
  secondaryAction: PropTypes.func.isRequired.describe(
    'Secondary callback triggered when submitting modal.'
  ),
  schema: PropTypes.object.isRequired.describe(
    'A class schema, mapping field names to their Type strings.'
  ),
  audienceInfo: PropTypes.object.describe(
    'Audience info (name, query, platforms) to prepopulate the dialog.'
  ),
  disableNewSegment: PropTypes.bool.describe(
    'Flag if true to be disable creation of a temp one time use segment.'
  ),
  availableDevices: PropTypes.arrayOf(PropTypes.string).describe(
    'List of all availableDevices devices for push notifications.'
  ),
};

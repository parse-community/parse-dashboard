/*
 * Copyright (c) 2016-present, Parse, LLC
 * All rights reserved.
 *
 * This source code is licensed under the license found in the LICENSE file in
 * the root directory of this source tree.
 */
import CSRFInput from 'components/CSRFInput/CSRFInput.react';
import Icon from 'components/Icon/Icon.react';
import React from 'react';
import styles from 'components/LoginForm/LoginForm.scss';
import baseStyles from 'stylesheets/base.scss';

export default class LoginForm extends React.Component {
  constructor() {
    super();
    this.isSubmitted = false;
    this.handleSubmit = this.handleSubmit.bind(this);
    this.handlePageShow = this.handlePageShow.bind(this);
  }

  componentDidMount() {
    window.addEventListener('pageshow', this.handlePageShow);
  }

  componentWillUnmount() {
    window.removeEventListener('pageshow', this.handlePageShow);
  }

  // The form can be posted again if the page is restored with the back button
  handlePageShow(event) {
    if (event.persisted) {
      this.isSubmitted = false;
    }
  }

  // Posts the form only once, because the first post replaces the session and its CSRF token
  handleSubmit(event) {
    if (this.isSubmitted || this.props.disableSubmit) {
      event.preventDefault();
      return;
    }
    this.isSubmitted = true;
    this.props.formSubmit?.();
  }

  render() {
    return (
      <div className={styles.login} style={{ marginTop: this.props.marginTop || '-220px' }}>
        <Icon width={80} height={80} name="infinity" fill="#093A59" />
        <form
          method="post"
          action={this.props.endpoint}
          className={styles.form}
          onSubmit={this.handleSubmit}
        >
          <CSRFInput />
          <div className={styles.header}>{this.props.header}</div>
          {this.props.children}
          <div className={styles.footer}>
            <div className={baseStyles.verticalCenter} style={{ width: '100%' }}>
              {this.props.footer}
            </div>
          </div>
          <input
            type="submit"
            disabled={!!this.props.disableSubmit}
            className={styles.submit}
            value={this.props.action}
          />
        </form>
      </div>
    );
  }
}
